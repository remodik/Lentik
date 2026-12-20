"""Семейный WS через ASGI с настоящей тестовой PostgreSQL."""

import asyncio
import json
from contextlib import AsyncExitStack, asynccontextmanager

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.jwt import COOKIE_NAME
from app.core.permissions import Perm
from app.main import app
from app.models.chat import Chat
from app.models.message import Message
from app.models.permission_override import ChatPermissionOverride
from app.routers import families
from app.services import calls

from .conftest import add_member, make_family, make_user, token_for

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

    async def receive(self, kind):
        async with asyncio.timeout(4):
            while True:
                frame = await self.outbox.get()
                assert frame["type"] == "websocket.send", frame
                data = json.loads(frame["text"])
                if data["type"].startswith("call:"):
                    assert data["type"] == "call:" + kind, data
                    return data


@asynccontextmanager
async def connect(fid, user):
    client = Client()
    scope = {
        "type": "websocket",
        "path": f"/families/{fid}/ws",
        "query_string": b"",
        "headers": [(b"cookie", f"{COOKIE_NAME}={token_for(user)}".encode())],
        "scheme": "ws",
        "subprotocols": [],
    }
    task = asyncio.create_task(app(scope, client.inbox.get, client.outbox.put))
    client.inbox.put_nowait({"type": "websocket.connect"})
    try:
        assert (await asyncio.wait_for(client.outbox.get(), 4))[
            "type"
        ] == "websocket.accept"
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
    for module in (calls, families):
        monkeypatch.setattr(module, "AsyncSessionLocal", sessions)
    a = await make_user(db, "call_owner")
    b = await make_user(db, "call_member")
    family = await make_family(db, a)
    await add_member(db, family.id, b)
    chat = Chat(family_id=family.id, name="Семья")
    db.add(chat)
    await db.commit()
    yield family.id, str(chat.id), a, b
    for task in list(calls._tasks):
        task.cancel()
    calls._local.pop(family.id, None)


async def test_lifecycle(room, db):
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
    assert msg.author_id is None and msg.text.startswith("Голосовой звонок")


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
    assert (
        await db.scalar(select(Message.text).where(Message.chat_id == chat))
        == "Пропущенный звонок"
    )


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
