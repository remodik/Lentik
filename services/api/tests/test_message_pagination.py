"""Регресс на keyset-пагинацию сообщений (GET /.../messages?before_id=).

Требует живой Postgres (см. conftest — тестовая БД lentik_test). Проверяет, что
подгрузка истории не теряет и не дублирует сообщения, даже когда несколько
сообщений имеют ОДИНАКОВЫЙ created_at (вставка в одну микросекунду). До фикса
курсор `created_at < anchor.created_at` выкидывал разом все сообщения с временем
анкора, и часть истории становилась недостижимой.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.models.chat import Chat
from app.models.message import Message

from .conftest import auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def _collect_all_pages(client, family_id, chat_id, headers, *, limit=2):
    """Проходит всю историю страницами limit, возвращает id в порядке сбора."""
    collected: list[str] = []
    before: str | None = None
    for _ in range(50):  # предохранитель от зацикливания
        url = f"/families/{family_id}/chats/{chat_id}/messages?limit={limit}"
        if before:
            url += f"&before_id={before}"
        resp = await client.get(url, headers=headers)
        assert resp.status_code == 200, resp.text
        page = resp.json()
        if not page:
            break
        collected.extend(m["id"] for m in page)
        before = page[0]["id"]  # страница отдаётся старые→новые, [0] — самый старый
        if len(page) < limit:
            break
    return collected


async def test_pagination_no_loss_on_equal_timestamps(db, client):
    owner = await make_user(db, "owner_pag")
    family = await make_family(db, owner)
    chat = Chat(family_id=family.id, name="general", created_by=owner.id)
    db.add(chat)
    await db.flush()

    base = datetime(2026, 1, 1, 12, 0, 0, tzinfo=timezone.utc)
    expected: list[str] = []

    # Три старых сообщения с уникальным временем.
    for i in range(3):
        m = Message(
            chat_id=chat.id,
            author_id=owner.id,
            text=f"old-{i}",
            created_at=base + timedelta(seconds=i),
        )
        db.add(m)
        await db.flush()
        expected.append(str(m.id))

    # Пять сообщений в ОДНУ И ТУ ЖЕ микросекунду — источник бага.
    same = base + timedelta(seconds=100)
    for i in range(5):
        m = Message(
            chat_id=chat.id,
            author_id=owner.id,
            text=f"same-{i}",
            created_at=same,
        )
        db.add(m)
        await db.flush()
        expected.append(str(m.id))

    await db.flush()

    headers = auth(token_for(owner))
    collected = await _collect_all_pages(client, family.id, chat.id, headers, limit=2)

    assert len(collected) == len(set(collected)), "пагинация вернула дубликаты"
    assert sorted(collected) == sorted(expected), (
        "keyset-пагинация должна вернуть все сообщения без потерь; "
        f"ожидали {len(expected)}, получили {len(collected)}"
    )


async def test_before_id_from_other_chat_is_ignored(db, client):
    """before_id из другого чата не должен ломать выдачу текущего чата
    (анкор скоупится по chat_id → трактуется как отсутствие курсора)."""
    owner = await make_user(db, "owner_pag2")
    family = await make_family(db, owner)
    chat_a = Chat(family_id=family.id, name="a", created_by=owner.id)
    chat_b = Chat(family_id=family.id, name="b", created_by=owner.id)
    db.add_all([chat_a, chat_b])
    await db.flush()

    a_msg = Message(chat_id=chat_a.id, author_id=owner.id, text="in-a")
    b_msg = Message(chat_id=chat_b.id, author_id=owner.id, text="in-b")
    db.add_all([a_msg, b_msg])
    await db.flush()

    headers = auth(token_for(owner))
    resp = await client.get(
        f"/families/{family.id}/chats/{chat_a.id}/messages?limit=50&before_id={b_msg.id}",
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    ids = [m["id"] for m in resp.json()]
    assert ids == [str(a_msg.id)]
