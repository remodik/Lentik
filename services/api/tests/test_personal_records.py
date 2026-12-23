"""Видимость личных записей, модерация общих и адресаты напоминаний."""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.permissions import Perm
from app.models.note import Note
from app.models.reminder import Reminder
from app.services import reminder_dispatcher
from app.ws.manager import ConnectionManager

from .conftest import (
    add_member,
    auth,
    grant_role,
    make_family,
    make_user,
    role_by_slug,
    token_for,
)

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest.mark.parametrize("kind", ["notes", "reminders"])
async def test_only_author_can_manage_private_records_and_change_visibility(
    db, client, kind
):
    owner = await make_user(db, "records_owner")
    author = await make_user(db, "records_author")
    moderator = await make_user(db, "records_moderator")
    family = await make_family(db, owner)
    membership = await add_member(db, family.id, author)
    manager = await add_member(db, family.id, moderator)
    role = await role_by_slug(db, family.id, "parent")
    role.permissions |= int(Perm.MANAGE_NOTES | Perm.MANAGE_REMINDERS)
    await grant_role(db, manager, role)

    own = auth(token_for(author))
    other = auth(token_for(moderator))
    collection = f"/families/{family.id}/{kind}"
    body = {"title": "Семейная запись", "is_personal": False}
    if kind == "reminders":
        body["remind_at"] = (datetime.now(UTC) + timedelta(days=1)).isoformat()
    created = await client.post(collection, headers=own, json=body)
    assert created.status_code == 201, created.text
    record_id = created.json()["id"]
    path = f"/{kind}/{record_id}"

    # Клиенты могут присылать неизменившийся флаг вместе с заголовком.
    edited = await client.patch(
        path, headers=other, json={"title": "Правка", "is_personal": False}
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["title"] == "Правка"
    hidden = await client.patch(path, headers=other, json={"is_personal": True})
    assert hidden.status_code == 403
    private = await client.patch(
        path, headers=own, json={"title": "Только мне", "is_personal": True}
    )
    assert private.status_code == 200, private.text
    for headers in (other, auth(token_for(owner))):
        assert (await client.get(collection, headers=headers)).json() == []
        if kind == "reminders":
            assert (await client.get(path, headers=headers)).status_code == 403
            assert (
                await client.post(f"{path}/toggle-done", headers=headers)
            ).status_code == 403
        for change in ({"title": "Правка"}, {"is_personal": False}):
            assert (
                await client.patch(path, headers=headers, json=change)
            ).status_code == 403
        assert (await client.delete(path, headers=headers)).status_code == 403

    (record,) = (await client.get(collection, headers=own)).json()
    assert record["title"] == "Только мне" and record["is_personal"]
    shared = await client.patch(path, headers=own, json={"is_personal": False})
    assert shared.status_code == 200, shared.text
    assert not shared.json()["is_personal"]
    assert (await client.delete(path, headers=other)).status_code == 204

    created = await client.post(
        collection, headers=own, json={**body, "is_personal": True}
    )
    assert created.status_code == 201, created.text
    path = f"/{kind}/{created.json()['id']}"
    await db.delete(membership)
    await db.flush()
    assert (
        await client.patch(path, headers=own, json={"title": "Правка"})
    ).status_code == 403
    assert (await client.delete(path, headers=own)).status_code == 403


@pytest.mark.parametrize("kind,model", [("notes", Note), ("reminders", Reminder)])
async def test_moderation_rechecks_current_visibility(db, client, kind, model):
    owner = await make_user(db, "changing_owner")
    author = await make_user(db, "changing_author")
    family = await make_family(db, owner)
    await add_member(db, family.id, author)
    values = {"remind_at": datetime.now(UTC)} if model is Reminder else {}
    record = model(
        family_id=family.id,
        author_id=author.id,
        title="Запись",
        is_personal=False,
        **values,
    )
    db.add(record)
    await db.flush()
    # Сессия запомнила общую запись, но к моменту правки в БД она уже личная.
    await db.execute(
        update(model)
        .where(model.id == record.id)
        .values(is_personal=True)
        .execution_options(synchronize_session=False)
    )
    assert not record.is_personal
    result = await client.patch(
        f"/{kind}/{record.id}", headers=auth(token_for(owner)), json={"title": "Правка"}
    )
    assert result.status_code == 403
    await db.refresh(record)
    assert record.is_personal and record.title == "Запись"


async def test_familyless_reminder_is_private_even_without_flag(db, client):
    author = await make_user(db, "standalone_author")
    other = await make_user(db, "standalone_other")
    record = Reminder(author_id=author.id, title="Личное", remind_at=datetime.now(UTC))
    db.add(record)
    await db.flush()
    path = f"/reminders/{record.id}"
    assert (await client.get(path, headers=auth(token_for(other)))).status_code == 403
    assert (await client.get(path, headers=auth(token_for(author)))).status_code == 200


async def test_reminder_recipients_match_for_websocket_and_push(db, monkeypatch):
    owner = await make_user(db, "delivery_owner")
    author = await make_user(db, "delivery_author")
    former = await make_user(db, "delivery_former")
    family = await make_family(db, owner)
    await add_member(db, family.id, author)
    due = datetime.now(UTC) - timedelta(minutes=1)
    for user, private, title in (
        (author, True, "Личное"),
        (author, False, "Для всех"),
        (former, True, "Ушедший участник"),
        (None, True, "Без автора"),
    ):
        db.add(
            Reminder(
                family_id=family.id,
                author_id=user.id if user else None,
                title=title,
                is_personal=private,
                remind_at=due,
            )
        )
    await db.commit()
    sessions = async_sessionmaker(
        db.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    monkeypatch.setattr(reminder_dispatcher, "AsyncSessionLocal", sessions)
    manager = ConnectionManager()
    monkeypatch.setattr(reminder_dispatcher, "ws_manager", manager)

    class Inbox:
        def __init__(self):
            self.received = {}

        async def send_text(self, text):
            event = json.loads(text)
            self.received[event["title"]] = event["reminder_id"]

    sockets = {user.id: Inbox() for user in (owner, author, former)}
    for user_id, inbox in sockets.items():
        await manager.connect_family(family.id, inbox, user_id=user_id)
    pushes = {}

    async def capture_push(recipients, payload):
        pushes[payload["body"]] = (set(recipients), payload["mobile"])

    monkeypatch.setattr(reminder_dispatcher, "send_push_to_users", capture_push)
    assert await reminder_dispatcher.dispatch_due_reminders() == 4
    assert set(sockets[owner.id].received) == {"Для всех"}
    assert set(sockets[author.id].received) == {"Для всех", "Личное"}
    assert not sockets[former.id].received
    assert set(pushes) == {"Для всех", "Личное"}
    for title, (recipients, target) in pushes.items():
        assert recipients == (
            {author.id} if title == "Личное" else {owner.id, author.id}
        )
        assert target == {
            "type": "reminder",
            "familyId": str(family.id),
            "reminderId": sockets[author.id].received[title],
        }
        assert await db.get(Reminder, UUID(target["reminderId"])) is not None
