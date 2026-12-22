"""Семейный WS через ASGI с настоящей тестовой PostgreSQL."""

import asyncio
import json
from contextlib import AsyncExitStack, asynccontextmanager
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core import redis_client
from app.core.jwt import COOKIE_NAME
from app.core.permissions import Perm
from app.main import app
from app.models.access_refresh import AccessRefresh
from app.models.chat import Chat
from app.models.message import Message
from app.models.permission_override import ChatPermissionOverride
from app.routers import chats, families
from app.services import access_refresh, calls
from app.ws import manager
from app.ws.manager import ws_manager

from .conftest import add_member, auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


class Client:
    def __init__(self):
        self.inbox = asyncio.Queue()
        self.outbox = asyncio.Queue()

    async def send(self, kind, **fields):
        self.inbox.put_nowait(
            {
                "type": "websocket.receive",
                "text": json.dumps({"type": "call:" + kind, **fields}),
            }
        )

    async def receive(self, *kinds):
        async with asyncio.timeout(4):
            while True:
                frame = await self.outbox.get()
                assert frame["type"] == "websocket.send", frame
                data = json.loads(frame["text"])
                if data["type"].startswith("call:"):
                    assert data["type"] in {"call:" + kind for kind in kinds}, data
                    return data


def socket_scope(fid, user, chat_id=None):
    path = f"/families/{fid}" + (f"/chats/{chat_id}" if chat_id else "")
    return {
        "type": "websocket",
        "path": f"{path}/ws",
        "query_string": b"",
        "headers": [(b"cookie", f"{COOKIE_NAME}={token_for(user)}".encode())],
        "scheme": "ws",
        "subprotocols": [],
    }


@asynccontextmanager
async def connect(fid, user, chat_id=None):
    client = Client()
    scope = socket_scope(fid, user, chat_id)
    task = asyncio.create_task(app(scope, client.inbox.get, client.outbox.put))
    client.inbox.put_nowait({"type": "websocket.connect"})
    try:
        assert (await asyncio.wait_for(client.outbox.get(), 4))[
            "type"
        ] == "websocket.accept"
        if not chat_id:
            client.active = (await client.receive("active_list"))["calls"]
        client.inbox.put_nowait({"type": "websocket.receive", "text": "ping"})
        async with asyncio.timeout(4):
            while (await client.outbox.get()).get("text") != "pong":
                pass
        yield client
    finally:
        client.inbox.put_nowait({"type": "websocket.disconnect", "code": 1000})
        await asyncio.wait_for(task, 4)


@pytest_asyncio.fixture(loop_scope="session")
async def room(db, monkeypatch):
    sessions = async_sessionmaker(
        db.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    for module in (access_refresh, calls, chats, families, manager):
        monkeypatch.setattr(module, "AsyncSessionLocal", sessions)
    a = await make_user(db, "call_owner")
    b = await make_user(db, "call_member")
    family = await make_family(db, a)
    await add_member(db, family.id, b)
    chat = Chat(family_id=family.id, name="Семья")
    db.add(chat)
    await db.commit()
    redis = await redis_client.get_redis()
    if redis_client.is_enabled():
        assert redis is not None
        await ws_manager.start()
    try:
        yield family.id, str(chat.id), a, b
    finally:
        tasks = list(calls._tasks)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        calls._local.pop(family.id, None)
        if redis:
            await ws_manager.stop()
            await redis.delete(f"lentik:calls:{family.id}")


async def test_lifecycle(room, db, client):
    fid, chat, a, b = room
    async with connect(fid, a) as alice, connect(fid, b) as bob:
        assert alice.active == bob.active == []
        await alice.send("start", chat_id=chat)
        joined = await alice.receive("joined")
        cid = joined["call_id"]
        assert joined["ice_servers"]
        assert (await bob.receive("incoming"))["from_user_id"] == str(a.id)
        await bob.send("join", call_id=cid)
        assert len((await bob.receive("joined"))["participants"]) == 2
        await alice.receive("participant_joined")
        offer = {"type": "offer", "sdp": "test"}
        await alice.send("signal", call_id=cid, target_user_id=str(b.id), data=offer)
        assert await bob.receive("signal") == {
            "type": "call:signal",
            "from_user_id": str(a.id),
            "data": offer,
            "call_id": cid,
        }
        await bob.send("mute", call_id=cid, muted=True)
        assert (await alice.receive("participant_muted"))["muted"]
        await bob.receive("participant_muted")
        await bob.send("leave", call_id=cid)
        await bob.receive("participant_left")
        await alice.receive("participant_left")
        await alice.send("leave", call_id=cid)
        await alice.receive("participant_left")
        assert (await alice.receive("ended"))["reason"] == "empty"
    msg = await db.scalar(select(Message).where(Message.chat_id == chat))
    assert msg.author_id is None and msg.system_event == "call_ended"
    # Одинаковый текст сообщения удалённого автора не делает его системным.
    db.add(Message(chat_id=msg.chat_id, author_id=None, text=msg.text))
    await db.flush()
    history = await client.get(
        f"/families/{fid}/chats/{chat}/messages", headers=auth(token_for(a))
    )
    assert history.status_code == 200
    assert {row["system_event"] for row in history.json()} == {None, "call_ended"}


async def test_private_and_foreign_chat(room, db):
    fid, chat, a, b = room
    foreign = await make_family(db, b)
    other = Chat(family_id=foreign.id, name="Другие")
    db.add_all(
        [
            other,
            ChatPermissionOverride(
                chat_id=chat, user_id=b.id, deny=int(Perm.VIEW_CHANNEL), allow=0
            ),
        ]
    )
    await db.commit()
    async with connect(fid, a) as alice:
        await alice.send("start", chat_id=chat)
        cid = (await alice.receive("joined"))["call_id"]
        async with connect(fid, b) as bob:
            assert not bob.active
            for key in (chat, str(other.id)):
                await bob.send("start", chat_id=key)
                await bob.receive("error")
            await bob.send("join", call_id=cid)
            await bob.receive("error")
            await bob.send(
                "signal",
                call_id=cid,
                target_user_id=str(a.id),
                data={"type": "offer", "sdp": "test"},
            )
            await bob.receive("error")
        await alice.send("leave", call_id=cid)
        await alice.receive("participant_left")
        await alice.receive("ended")


async def test_reconnect_and_grace(room, monkeypatch, db):
    fid, chat, a, _b = room
    monkeypatch.setattr(calls, "GRACE_SECONDS", 0.15)
    async with connect(fid, a) as alice:
        await alice.send("start", chat_id=chat)
        cid = (await alice.receive("joined"))["call_id"]
    async with connect(fid, a) as again:
        assert again.active[0]["call_id"] == cid
        await again.send("start", chat_id=chat)
        assert (await again.receive("joined"))["call_id"] == cid
        await asyncio.sleep(0.25)
        await again.send("mute", call_id=cid, muted=True)
        await again.receive("participant_muted")
    await asyncio.sleep(0.3)
    msg = await db.scalar(select(Message).where(Message.chat_id == chat))
    assert msg.text == "Пропущенный звонок"
    assert msg.system_event == "call_missed"


async def test_decline_and_timeout(room, monkeypatch):
    fid, chat, a, b = room
    monkeypatch.setattr(calls, "RING_SECONDS", 0.3)
    async with connect(fid, a) as alice, connect(fid, b) as bob:
        await alice.send("start", chat_id=chat)
        cid = (await alice.receive("joined"))["call_id"]
        await bob.receive("incoming")
        await bob.send("decline", call_id=cid)
        await bob.receive("declined")
        assert (await alice.receive("ended"))["reason"] == "timeout"


async def test_mesh_limit_and_start_existing(room, db):
    fid, chat, a, b = room
    users = [a, b]
    for i in range(5):
        user = await make_user(db, f"mesh_{i}")
        await add_member(db, fid, user)
        users.append(user)
    await db.commit()
    async with AsyncExitStack() as stack:
        first = await stack.enter_async_context(connect(fid, a))
        await first.send("start", chat_id=chat)
        cid = (await first.receive("joined"))["call_id"]
        for count, user in enumerate(users[1:], 2):
            client = await stack.enter_async_context(connect(fid, user))
            assert client.active[0]["call_id"] == cid
            await client.send("start", chat_id=chat)
            if count == 7:
                assert "6" in (await client.receive("error"))["message"]
            else:
                joined = await client.receive("joined")
                assert joined["call_id"] == cid and len(joined["participants"]) == count


async def test_override_removes_peer_before_next_join(room, db, client):
    fid, chat, owner, member = room
    third = await make_user(db, "call_third")
    await add_member(db, fid, third)
    await db.commit()
    async with connect(fid, owner) as alice, connect(fid, member) as bob:
        await alice.send("start", chat_id=chat)
        cid = (await alice.receive("joined"))["call_id"]
        await bob.receive("incoming")
        await bob.send("join", call_id=cid)
        await bob.receive("joined")
        await alice.receive("participant_joined")
        await deny_view(client, room)
        assert (await alice.receive("participant_left"))["user_id"] == str(member.id)
        assert (await bob.receive("ended"))["call_id"] == cid
        async with connect(fid, third) as carol:
            await carol.send("join", call_id=cid)
            joined = await carol.receive("joined")
            assert {p["user_id"] for p in joined["participants"]} == {
                str(owner.id),
                str(third.id),
            }


async def test_signal_rechecks_both_participants(room, db):
    fid, chat, owner, member = room
    async with connect(fid, owner) as alice, connect(fid, member) as bob:
        await alice.send("start", chat_id=chat)
        cid = (await alice.receive("joined"))["call_id"]
        await bob.receive("incoming")
        await bob.send("join", call_id=cid)
        await bob.receive("joined")
        await alice.receive("participant_joined")
        # Изменение из другой транзакции до уведомления о смене прав.
        db.add(
            ChatPermissionOverride(
                chat_id=chat, user_id=member.id, allow=0, deny=int(Perm.VIEW_CHANNEL)
            )
        )
        await db.commit()
        await alice.send(
            "signal",
            call_id=cid,
            target_user_id=str(member.id),
            data={"type": "offer", "sdp": "test"},
        )
        # Ответ сокета и событие через Redis доставляются независимо.
        events = [await alice.receive("participant_left", "error") for _ in range(2)]
        assert {event["type"] for event in events} == {
            "call:participant_left",
            "call:error",
        }
        assert (await bob.receive("ended"))["call_id"] == cid
        await bob.send(
            "signal",
            call_id=cid,
            target_user_id=str(owner.id),
            data={"type": "answer", "sdp": "test"},
        )
        await bob.receive("error")


async def deny_view(client, room):
    fid, chat, owner, member = room
    response = await client.put(
        f"/families/{fid}/chats/{chat}/permissions/members/{member.id}",
        headers=auth(token_for(owner)),
        json={"allow": 0, "deny": int(Perm.VIEW_CHANNEL)},
    )
    assert response.status_code == 200, response.text


@asynccontextmanager
async def ringing(room):
    fid, chat, owner, member = room
    async with connect(fid, owner) as alice, connect(fid, member) as bob:
        await alice.send("start", chat_id=chat)
        cid = (await alice.receive("joined"))["call_id"]
        assert (await bob.receive("incoming"))["call_id"] == cid
        yield alice, bob, cid


async def test_revoke_unanswered_invitation(room, client):
    async with ringing(room) as (alice, bob, cid):
        await deny_view(client, room)
        assert await bob.receive("ended") == {"type": "call:ended", "call_id": cid}
        await alice.send("leave", call_id=cid)
        await alice.receive("participant_left")
        await alice.receive("ended")
        await bob.send("join", call_id=cid)
        await bob.receive("error")


async def test_revoke_filters_open_chat_socket(room, client):
    fid, chat, owner, member = room
    async with (
        ringing(room) as (alice, bob, cid),
        connect(fid, member, chat) as denied,
        connect(fid, owner, chat) as allowed,
    ):
        await bob.send("join", call_id=cid)
        await bob.receive("joined")
        await alice.receive("participant_joined")
        await deny_view(client, room)
        await alice.receive("participant_left")
        await bob.receive("ended")
        await alice.send("leave", call_id=cid)
        await alice.receive("participant_left")
        await alice.receive("ended")
        # Событие ended идёт после new_message через тот же канал Redis.
        frame = await asyncio.wait_for(allowed.outbox.get(), 2)
        assert json.loads(frame["text"])["message"]["system_event"] == "call_ended"
        assert denied.outbox.empty()


@pytest.mark.skipif(
    not redis_client.is_enabled(), reason="Нужен Redis для проверки блокировки"
)
async def test_revoke_retries_after_redis_lock_timeout(room, client, db):
    fid, _, _, member = room
    redis = await redis_client.get_redis()
    key = f"lentik:calls:{fid}"
    async with ringing(room) as (alice, bob, cid):
        await bob.send("join", call_id=cid)
        await bob.receive("joined")
        await alice.receive("participant_joined")
        async with redis.lock(key + ":lock", timeout=10):
            await deny_view(client, room)
            assert await db.scalar(
                select(AccessRefresh.generation).where(AccessRefresh.family_id == fid)
            )
            assert await db.scalar(
                select(ChatPermissionOverride.deny).where(
                    ChatPermissionOverride.user_id == member.id
                )
            ) == int(Perm.VIEW_CHANNEL)

        # Повтор из новой сессии, без нового HTTP-запроса или сигнала WebRTC.
        await access_refresh.retry_pending()
        assert (await bob.receive("ended"))["call_id"] == cid
        assert (await alice.receive("participant_left"))["user_id"] == str(member.id)
        assert (
            str(member.id) not in json.loads(await redis.get(key))[cid]["participants"]
        )
        assert await db.get(AccessRefresh, fid) is None


async def test_ping_checks_access_even_without_router_notification(room, db):
    _, chat, _, member = room
    async with ringing(room) as (alice, bob, cid):
        await bob.send("join", call_id=cid)
        await bob.receive("joined")
        await alice.receive("participant_joined")
        db.add(
            ChatPermissionOverride(
                chat_id=chat, user_id=member.id, allow=0, deny=int(Perm.VIEW_CHANNEL)
            )
        )
        await db.commit()
        alice.inbox.put_nowait({"type": "websocket.receive", "text": "ping"})
        assert (await asyncio.wait_for(alice.outbox.get(), 4))["text"] == "pong"
        assert (await bob.receive("ended"))["call_id"] == cid
        assert (await alice.receive("participant_left"))["user_id"] == str(member.id)


async def test_old_delivery_cannot_clear_new_access_change(room, db):
    fid, _, _, _ = room
    generation = uuid4()
    db.add(AccessRefresh(family_id=fid, generation=generation))
    await db.commit()
    await access_refresh._deliver(db, fid, uuid4())
    assert (
        await db.scalar(
            select(AccessRefresh.generation).where(AccessRefresh.family_id == fid)
        )
        == generation
    )
    await access_refresh.retry_pending()
    assert await db.get(AccessRefresh, fid) is None


async def test_chat_socket_rejects_restricted_chat_without_birthday(room, db):
    fid, chat, _, member = room
    restricted = await db.get(Chat, UUID(chat))
    restricted.is_18plus = True
    await db.commit()
    connection = Client()
    scope = socket_scope(fid, member, chat)
    connection.inbox.put_nowait({"type": "websocket.connect"})
    async with asyncio.timeout(4):
        await app(scope, connection.inbox.get, connection.outbox.put)
    frame = connection.outbox.get_nowait()
    assert (frame["type"], frame["code"]) == ("websocket.close", 4003)


async def test_join_notifies_other_tabs_without_echo_to_answering_socket(room, client):
    fid, _, _, member = room
    async with connect(fid, member) as other, ringing(room) as (alice, bob, cid):
        assert (await other.receive("incoming"))["call_id"] == cid
        await bob.send("join", call_id=cid)
        await bob.receive("joined")
        await alice.receive("participant_joined")
        await bob.send("leave", call_id=cid)
        await bob.receive("participant_left")
        await alice.receive("participant_left")
        event = await other.receive("participant_joined")
        assert event["call_id"] == cid and event["user_id"] == str(member.id)
        await other.receive("participant_left")
        await deny_view(client, room)
        await alice.send("leave", call_id=cid)
        await alice.receive("participant_left")
        await alice.receive("ended")
        await other.send("join", call_id=cid)
        await other.receive("error")
