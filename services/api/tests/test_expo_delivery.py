"""Доставка Web Push и Expo с настоящими подписками в тестовой БД."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.push_subscription import ExpoPushReceipt, PushSubscription
from app.services import push
from .conftest import make_user

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest.fixture
def delivery(db, monkeypatch):
    # Фоновые сессии видят данные теста в той же внешней транзакции.
    sessions = async_sessionmaker(
        db.bind, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    monkeypatch.setattr(push, "AsyncSessionLocal", sessions)
    monkeypatch.setattr(push.settings, "vapid_public_key", "")


async def test_web_and_expo_use_separate_payloads(db, delivery, monkeypatch):
    user = await make_user(db, "push_delivery")
    mobile = PushSubscription(user_id=user.id, expo_push_token="ExpoPushToken[one]")
    web = PushSubscription(user_id=user.id, endpoint="https://example.test", p256dh="k", auth="a")
    db.add_all([mobile, web])
    await db.commit()
    monkeypatch.setattr(push, "is_push_enabled", lambda: True)
    sent = {}

    async def send_web(subscriptions, payload):
        sent["web"] = ([sub.id for sub in subscriptions], payload)

    async def post(client, path, payload):
        sent[path] = payload
        return [{"status": "ok", "id": "ticket-1"}]

    monkeypatch.setattr(push, "_send_web", send_web)
    monkeypatch.setattr(push, "_expo_post", post)
    target = {"type": "chat", "chatId": "chat-1", "familyId": "family-1"}
    await push.send_push_to_users([user.id], {"body": "Текст сообщения", "mobile": target})

    assert sent["web"] == ([web.id], {"body": "Текст сообщения"})
    (message,) = sent["send"]
    assert message["to"] == mobile.expo_push_token
    assert message["body"] == "Новое сообщение"
    assert message["data"] == {**target, "userId": str(user.id)}
    receipt = await db.get(ExpoPushReceipt, "ticket-1")
    assert receipt.subscription_id == mobile.id
    assert receipt.check_after < receipt.expires_at


@pytest.mark.parametrize("reassigned", [False, True])
async def test_receipt_retry_and_device_removal(db, delivery, monkeypatch, reassigned):
    user = await make_user(db, "push_receipt")
    sub = PushSubscription(user_id=user.id, expo_push_token="ExpoPushToken[device]")
    db.add(sub)
    await db.commit()
    now = datetime.now(timezone.utc)
    past = now - timedelta(minutes=1)
    db.add(ExpoPushReceipt(
        id="pending", subscription_id=sub.id, subscription_created_at=sub.created_at,
        check_after=past, expires_at=now + timedelta(hours=1),
    ))
    if reassigned:
        sub.user_id = (await make_user(db, "push_new_owner")).id
        sub.created_at = now + timedelta(seconds=1)
    await db.commit()
    results = {}

    async def post(client, path, payload):
        assert path == "getReceipts"
        assert payload == {"ids": ["pending"]}
        return results

    monkeypatch.setattr(push, "_expo_post", post)
    await push._check_expo_receipts()
    assert await db.scalar(select(ExpoPushReceipt.check_after)) > now
    await db.execute(update(ExpoPushReceipt).values(check_after=past))
    await db.commit()

    results["pending"] = {"status": "error", "details": {"error": "DeviceNotRegistered"}}
    await push._check_expo_receipts()
    assert await db.scalar(select(ExpoPushReceipt.id)) is None
    assert await db.scalar(select(PushSubscription.user_id)) == (sub.user_id if reassigned else None)


async def test_expo_failure_without_vapid_preserves_subscription(db, delivery, monkeypatch):
    user = await make_user(db, "push_failure")
    sub = PushSubscription(user_id=user.id, expo_push_token="ExpoPushToken[offline]")
    db.add(sub)
    await db.commit()
    requests = []

    async def unavailable(client, url, **kwargs):
        requests.append(url)
        return httpx.Response(503, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.AsyncClient, "post", unavailable)
    await push.send_push_to_users([user.id], {"mobile": {"type": "reminder"}})
    assert requests == [f"{push._EXPO_API}/send"]
    assert await db.scalar(select(PushSubscription.id)) == sub.id
    assert await db.scalar(select(ExpoPushReceipt.id)) is None


async def test_expired_receipt_is_purged_without_contacting_expo(db, delivery, monkeypatch):
    user = await make_user(db, "push_expired")
    sub = PushSubscription(user_id=user.id, expo_push_token="ExpoPushToken[expired]")
    db.add(sub)
    await db.commit()
    past = datetime.now(timezone.utc) - timedelta(hours=1)
    db.add(ExpoPushReceipt(
        id="expired", subscription_id=sub.id, subscription_created_at=sub.created_at,
        check_after=past, expires_at=past,
    ))
    await db.commit()

    async def unexpected_request(*args):
        pytest.fail("Истёкшее подтверждение не должно запрашиваться у Expo")

    monkeypatch.setattr(push, "_expo_post", unexpected_request)
    await push._check_expo_receipts()
    assert await db.scalar(select(ExpoPushReceipt.id)) is None
    assert await db.scalar(select(PushSubscription.id)) == sub.id
