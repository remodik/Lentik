"""Регрессии границ доступа к семейным WebSocket и bot gateway."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from uuid import UUID

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker
from starlette.websockets import WebSocket

from app.core.permissions import Perm
from app.models.bot import Bot
from app.models.channel import Channel
from app.models.permission_override import ChannelPermissionOverride
from app.models.user import User
from app.routers import bot_gateway as bot_gateway_module
from app.services.push import recipients_for_channel
from app.ws.manager import ConnectionManager, ws_manager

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


class FakeWebSocket:
    def __init__(self) -> None:
        self.messages: list[dict] = []
        self.close_code: int | None = None

    async def send_text(self, data: str) -> None:
        self.messages.append(json.loads(data))

    async def close(self, code: int) -> None:
        self.close_code = code


async def test_channel_post_not_delivered_without_view_channel(db, client):
    owner = await make_user(db, "ws_channel_owner")
    member = await make_user(db, "ws_channel_member")
    family = await make_family(db, owner)
    await add_member(db, family.id, member)
    channel = Channel(family_id=family.id, name="private", created_by=owner.id)
    db.add(channel)
    await db.flush()
    db.add(
        ChannelPermissionOverride(
            channel_id=channel.id,
            user_id=member.id,
            allow=0,
            deny=int(Perm.VIEW_CHANNEL),
        )
    )
    await db.flush()

    owner_socket = FakeWebSocket()
    denied_socket = FakeWebSocket()
    await ws_manager.connect_family(family.id, owner_socket, user_id=owner.id)
    await ws_manager.connect_family(family.id, denied_socket, user_id=member.id)
    try:
        response = await client.post(
            f"/families/{family.id}/channels/{channel.id}/posts",
            json={"text": "protected channel text"},
            headers=auth(token_for(owner)),
        )
        assert response.status_code == 201, response.text
        assert owner_socket.messages[-1]["post"]["text"] == "protected channel text"
        assert denied_socket.messages == []
    finally:
        ws_manager.disconnect_family(family.id, owner_socket)
        ws_manager.disconnect_family(family.id, denied_socket)


async def test_channel_post_18plus_filters_age_permission_and_bot(db, client):
    owner = await make_user(db, "ws_18_owner")
    owner.birthday = date(1990, 1, 1)
    underage = await make_user(db, "ws_18_underage")
    underage.birthday = date(datetime.now(UTC).year - 10, 1, 1)
    no_access = await make_user(db, "ws_18_no_access")
    no_access.birthday = date(1990, 1, 1)
    bot = await make_user(db, "ws_18_bot")
    bot.is_bot = True
    family = await make_family(db, owner)
    for user in (underage, no_access, bot):
        await add_member(db, family.id, user)
    channel = Channel(
        family_id=family.id,
        name="adult-private",
        created_by=owner.id,
        is_18plus=True,
    )
    db.add(channel)
    await db.flush()

    sockets = {user.id: FakeWebSocket() for user in (owner, underage, no_access, bot)}
    for user_id, socket in sockets.items():
        await ws_manager.connect_family(family.id, socket, user_id=user_id)
    try:
        response = await client.post(
            f"/families/{family.id}/channels/{channel.id}/posts",
            json={"text": "adult channel text"},
            headers=auth(token_for(owner)),
        )
        assert response.status_code == 201, response.text
        assert sockets[owner.id].messages[-1]["post"]["text"] == "adult channel text"
        assert sockets[underage.id].messages == []
        assert sockets[no_access.id].messages == []
        assert sockets[bot.id].messages == []
    finally:
        for socket in sockets.values():
            ws_manager.disconnect_family(family.id, socket)


async def _create_bot(client, family_id, owner, username: str) -> dict:
    response = await client.post(
        f"/families/{family_id}/bots",
        json={"username": username, "display_name": username},
        headers=auth(token_for(owner)),
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_delete_bot_closes_open_socket(db, client):
    owner = await make_user(db, "ws_delete_owner")
    family = await make_family(db, owner)
    created = await _create_bot(client, family.id, owner, "ws_delete_bot")
    socket = FakeWebSocket()
    bot_user_id = UUID(created["user_id"])
    await ws_manager.connect_family(family.id, socket, user_id=bot_user_id)

    response = await client.delete(
        f"/families/{family.id}/bots/{created['id']}",
        headers=auth(token_for(owner)),
    )

    assert response.status_code == 204, response.text
    assert socket.close_code is not None


async def test_regenerate_bot_token_closes_open_socket(db, client):
    owner = await make_user(db, "ws_regen_owner")
    family = await make_family(db, owner)
    created = await _create_bot(client, family.id, owner, "ws_regen_bot")
    socket = FakeWebSocket()
    bot_user_id = UUID(created["user_id"])
    await ws_manager.connect_family(family.id, socket, user_id=bot_user_id)

    response = await client.post(
        f"/families/{family.id}/bots/{created['id']}/token",
        headers=auth(token_for(owner)),
    )

    assert response.status_code == 200, response.text
    assert socket.close_code is not None


async def test_force_logout_uses_cross_instance_envelope(monkeypatch):
    user_id = UUID("11111111-1111-1111-1111-111111111111")
    family_id = UUID("22222222-2222-2222-2222-222222222222")
    origin = ConnectionManager()
    remote = ConnectionManager()
    remote_socket = FakeWebSocket()
    published: list[dict] = []

    async def publish(envelope: dict) -> bool:
        published.append(envelope)
        return True

    monkeypatch.setattr(origin, "_publish", publish)
    await remote.connect_family(family_id, remote_socket, user_id=user_id)

    await origin.force_logout_user(user_id)
    assert published == [{"kind": "force_logout", "user_id": str(user_id)}]

    await remote._handle_envelope(published[0])
    assert remote_socket.close_code is not None


async def test_filtered_family_delivery_omits_protected_channel_text():
    family_id = UUID("44444444-4444-4444-4444-444444444444")
    allowed_id = UUID("55555555-5555-5555-5555-555555555555")
    denied_id = UUID("66666666-6666-6666-6666-666666666666")
    manager = ConnectionManager()
    allowed_socket = FakeWebSocket()
    denied_socket = FakeWebSocket()
    await manager.connect_family(family_id, allowed_socket, user_id=allowed_id)
    await manager.connect_family(family_id, denied_socket, user_id=denied_id)

    await manager.broadcast_to_family_users(
        family_id,
        [allowed_id],
        {"type": "channel_post", "post": {"text": "protected"}},
    )

    assert allowed_socket.messages[-1]["post"]["text"] == "protected"
    assert denied_socket.messages == []


async def test_channel_recipients_enforce_view_age_access_and_bot(db):
    owner = await make_user(db, "recipient_owner")
    owner.birthday = date(1990, 1, 1)
    family = await make_family(db, owner)
    channel = Channel(
        family_id=family.id, name="Для взрослых", created_by=owner.id, is_18plus=True
    )
    db.add(channel)
    await db.flush()
    hidden = await make_user(db, "hidden_member")
    hidden.birthday = owner.birthday
    denied = await make_user(db, "no_age_permission")
    denied.birthday = owner.birthday
    minor = await make_user(db, "young_member")
    minor.birthday = date(datetime.now(UTC).year - 10, 1, 1)
    bot = await make_user(db, "recipient_bot")
    bot.is_bot = True
    adult = await make_user(db, "allowed_member")
    adult.birthday = owner.birthday
    role = await role_by_slug(db, family.id, "parent")
    for user in (hidden, denied, minor, bot, adult):
        membership = await add_member(db, family.id, user)
        if user is not denied:
            await grant_role(db, membership, role)
    db.add(
        ChannelPermissionOverride(
            channel_id=channel.id,
            user_id=hidden.id,
            allow=0,
            deny=int(Perm.VIEW_CHANNEL),
        )
    )
    await db.flush()
    recipients = await recipients_for_channel(
        db, family_id=family.id, channel_id=channel.id, is_18plus=True
    )
    assert set(recipients) == {owner.id, adult.id}


@pytest.mark.parametrize("revoked", [True, False], ids=["revoked", "banned"])
async def test_bot_gateway_ping_revalidation_closes_4001(
    db, client, monkeypatch, revoked
):
    owner = await make_user(db, "gateway_owner")
    family = await make_family(db, owner)
    created = await _create_bot(client, family.id, owner, "gateway_bot")
    sessions = async_sessionmaker(
        db.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    monkeypatch.setattr(bot_gateway_module, "AsyncSessionLocal", sessions)
    frames = []

    async def send(frame):
        frames.append(frame)

    async def receive():
        if not frames:
            return {"type": "websocket.connect"}
        assert json.loads(frames[-1]["text"])["type"] == "ready"
        if revoked:
            await db.delete(await db.get(Bot, UUID(created["id"])))
        else:
            user = await db.get(User, UUID(created["user_id"]))
            user.is_banned = True
        await db.commit()
        return {"type": "websocket.receive", "text": "ping"}

    socket = WebSocket(
        {
            "type": "websocket",
            "headers": [(b"authorization", f"Bearer {created['token']}".encode())],
        },
        receive,
        send,
    )
    await bot_gateway_module.bot_gateway(socket)
    assert frames[0]["type"] == "websocket.accept"
    assert frames[-1]["type"] == "websocket.close"
    assert frames[-1]["code"] == 4001
