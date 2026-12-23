from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.push_subscription import ExpoPushReceipt, PushSubscription
from app.services import push

from .conftest import auth, make_user, token_for


@pytest.mark.asyncio(loop_scope="session")
async def test_expo_subscription_moves_between_users_and_only_owner_can_remove(client, db):
    first = await make_user(db, "push-first")
    second = await make_user(db, "push-second")
    first_auth = auth(token_for(first))
    second_auth = auth(token_for(second))
    payload = {"expo_push_token": "ExponentPushToken[test-device_1]"}
    subscribe = "/me/push/expo/subscribe"
    unsubscribe = "/me/push/expo/unsubscribe"

    assert (await client.post(subscribe, json=payload)).status_code == 401
    invalid = await client.post(
        subscribe, json={"expo_push_token": "invalid"}, headers=first_auth
    )
    assert invalid.status_code == 422

    for headers in (first_auth, first_auth, second_auth):
        assert (await client.post(subscribe, json=payload, headers=headers)).status_code == 204

    assert (await client.post(unsubscribe, json=payload, headers=first_auth)).status_code == 204
    query = select(PushSubscription).where(PushSubscription.expo_push_token == payload["expo_push_token"])
    subscription = (await db.scalars(query)).one()
    assert subscription.user_id == second.id
    assert subscription.endpoint is None
    assert subscription.android_calls is False

    assert (await client.post(unsubscribe, json=payload, headers=second_auth)).status_code == 204
    assert (await db.scalars(query)).one_or_none() is None


@pytest.mark.asyncio(loop_scope="session")
async def test_expo_calls_require_device_opt_in_and_expire(client, db, monkeypatch):
    user = await make_user(db, "android-user")
    other = await make_user(db, "ios-user")
    subscribe = "/me/push/expo/subscribe"
    android = {"expo_push_token": "ExponentPushToken[android]"}
    ios = {"expo_push_token": "ExpoPushToken[ios]"}
    supported = {**android, "android_calls": True}
    for data in (ios, android, supported, supported):
        response = await client.post(
            subscribe, json=data, headers=auth(token_for(user))
        )
        assert response.status_code == 204
    db.add(
        PushSubscription(
            user_id=user.id, endpoint="https://web.test", p256dh="k", auth="a"
        )
    )
    await db.commit()
    sessions = async_sessionmaker(
        db.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    monkeypatch.setattr(push, "AsyncSessionLocal", sessions)
    outgoing = []

    async def capture(_client, path, batch):
        assert path == "send"
        outgoing.extend(batch)
        return [{"status": "ok", "id": str(uuid4())} for _ in batch]

    monkeypatch.setattr(push, "_expo_post", capture)
    base = {"callId": str(uuid4()), "familyId": str(uuid4())}
    incoming = {
        **base,
        "type": "incoming_call",
        "expiresAt": int(push.time() * 1000) + 45000,
    }
    ended = {**base, "type": "call_ended"}
    await push.send_call_push({user.id}, incoming)
    assert len(outgoing) == 1
    message = outgoing.pop()
    assert 0 < message.pop("ttl") <= 45
    assert message == {
        "to": android["expo_push_token"],
        "priority": "high",
        "data": {**incoming, "userId": str(user.id)},
    }
    assert await db.scalar(select(ExpoPushReceipt.id))
    await push.send_call_push({user.id}, {**incoming, "expiresAt": 1})
    assert outgoing == []
    await push.send_call_push({user.id}, ended)
    assert outgoing.pop() == {
        "to": android["expo_push_token"],
        "priority": "high",
        "ttl": 60,
        "data": {**ended, "userId": str(user.id)},
    }

    # Предыдущая версия приложения и смена владельца не наследуют поддержку звонков.
    for owner in (user, other):
        await client.post(subscribe, json=supported, headers=auth(token_for(user)))
        await client.post(subscribe, json=android, headers=auth(token_for(owner)))
        await push.send_call_push({user.id, other.id}, incoming)
        assert outgoing == []

    # Обычный push о сообщении сохранил прежнее оформление на обеих платформах.
    monkeypatch.setattr(push, "is_push_enabled", lambda: False)
    await push.send_push_to_users([user.id, other.id], {"mobile": {"type": "chat"}})
    assert {message["to"] for message in outgoing} == {
        android["expo_push_token"],
        ios["expo_push_token"],
    }
    assert all(message["title"] and message["body"] for message in outgoing)
