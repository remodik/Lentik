"""Отправка Web Push и Expo Push и проверка результатов доставки."""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from time import time
from typing import Iterable
from uuid import UUID

import httpx
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert

from app.core.config import settings
from app.db.session import AsyncSessionLocal
from app.models.push_subscription import ExpoPushReceipt, PushSubscription

logger = logging.getLogger(__name__)

_EXPO_API = "https://exp.host/--/api/v2/push"
_EXPO_CHANNEL = "lentik"
_RECEIPT_DELAY = timedelta(minutes=15)
_RECEIPT_RETRY = timedelta(minutes=5)
_RECEIPT_LIFETIME = timedelta(hours=24)
_EXPO_PREVIEWS = {
    "chat": ("Лентик", "Новое сообщение"),
    "reminder": ("Лентик", "Сработало напоминание"),
    "calendar": ("Лентик", "Скоро событие в календаре"),
}


def is_push_enabled() -> bool:
    return bool(settings.vapid_public_key and settings.vapid_private_key)


async def recipients_for_family(db, family_id: UUID) -> list[UUID]:
    """user_id всех участников семьи (для рассылки семейных уведомлений)."""
    from sqlalchemy import select

    from app.models.membership import Membership

    rows = await db.scalars(
        select(Membership.user_id).where(Membership.family_id == family_id)
    )
    return list(rows.all())


async def _recipients_with_view_access(
    db,
    *,
    family_id: UUID,
    target_id: UUID,
    is_18plus: bool,
    permissions_loader,
    candidate_ids: set[UUID] | None = None,
    exclude_user_id: UUID | None = None,
    exclude_bots: bool = False,
) -> list[UUID]:
    """Участники, которым разрешено видеть чат/канал и его 18+ контент."""
    from sqlalchemy import select

    from app.core.permissions import Perm, has_perm
    from app.models.membership import Membership
    from app.models.user import User
    from app.services.bans import is_banned_now
    from app.services.roles import effective_permissions

    query = (
        select(Membership, User)
        .join(User, User.id == Membership.user_id)
        .where(Membership.family_id == family_id)
    )
    if exclude_bots:
        query = query.where(User.is_bot.is_(False))
    if candidate_ids is not None:
        query = query.where(Membership.user_id.in_(candidate_ids))
    if exclude_user_id is not None:
        query = query.where(Membership.user_id != exclude_user_id)
    rows = (await db.execute(query)).all()

    recipients: list[UUID] = []
    today = datetime.now(timezone.utc).date()
    for membership, user in rows:
        if is_banned_now(user):
            continue
        if is_18plus:
            birthday = user.birthday
            if birthday is None:
                continue
            age = today.year - birthday.year - (
                (today.month, today.day) < (birthday.month, birthday.day)
            )
            if age < 18:
                continue

        is_owner = membership.role.value == "owner"
        if not is_owner:
            target_permissions = await permissions_loader(
                db, membership, [target_id]
            )
            if not has_perm(
                target_permissions.get(target_id, 0), Perm.VIEW_CHANNEL
            ):
                continue
            if is_18plus:
                family_permissions = await effective_permissions(db, membership.id)
                if not has_perm(family_permissions, Perm.ACCESS_18PLUS):
                    continue
        recipients.append(membership.user_id)
    return recipients


async def recipients_for_chat(db, chat, candidate_ids: set[UUID] | None = None) -> list[UUID]:
    """Допущенные к событиям чата пользователи на момент отправки."""
    from app.services.roles import effective_permissions_for_chats

    return await _recipients_with_view_access(
        db,
        family_id=chat.family_id,
        target_id=chat.id,
        is_18plus=chat.is_18plus,
        permissions_loader=effective_permissions_for_chats,
        candidate_ids=candidate_ids,
        exclude_bots=bool(chat.encryption_protocol),
    )


async def recipients_for_channel(
    db,
    *,
    family_id: UUID,
    channel_id: UUID,
    is_18plus: bool,
) -> list[UUID]:
    """Получатели события канала с теми же gates, что и HTTP-чтение."""
    from app.services.roles import effective_permissions_for_channels

    return await _recipients_with_view_access(
        db,
        family_id=family_id,
        target_id=channel_id,
        is_18plus=is_18plus,
        permissions_loader=effective_permissions_for_channels,
    )


def _send_one(subscription_info: dict, data: dict) -> int | None:
    """Отправляет один push (синхронно). Возвращает HTTP-статус при ошибке
    push-сервиса (для отбраковки просроченных) или None при успехе."""
    from pywebpush import WebPushException, webpush

    try:
        webpush(
            subscription_info=subscription_info,
            data=json.dumps(data, ensure_ascii=False),
            vapid_private_key=settings.vapid_private_key,
            vapid_claims={"sub": settings.vapid_subject},
            ttl=3600,
        )
        return None
    except WebPushException as exc:
        return getattr(getattr(exc, "response", None), "status_code", 0) or 0
    except Exception:  # noqa: BLE001
        logger.exception("web push send failed")
        return None


async def _expo_post(client: httpx.AsyncClient, path: str, payload: list | dict):
    try:
        response = await client.post(f"{_EXPO_API}/{path}", json=payload)
        response.raise_for_status()
        result = response.json()
        if not isinstance(result, dict) or result.get("errors"):
            logger.warning("Expo Push %s: ошибка API", path)
            return None
        return result.get("data")
    except httpx.HTTPStatusError as exc:
        logger.warning("Expo Push %s: HTTP %s", path, exc.response.status_code)
    except (httpx.RequestError, ValueError) as exc:
        logger.warning("Expo Push %s: %s", path, type(exc).__name__)
    return None


def _device_not_registered(result: dict) -> bool:
    if result.get("status") != "error":
        return False
    details = result.get("details")
    error = details.get("error") if isinstance(details, dict) else None
    if error != "DeviceNotRegistered":
        logger.warning("Expo Push: ошибка доставки (%s)", error or "неизвестная")
    return error == "DeviceNotRegistered"


async def _delete_expired_subscription(db, subscription_id: UUID, created_at: datetime):
    await db.execute(
        delete(PushSubscription).where(
            PushSubscription.id == subscription_id,
            PushSubscription.created_at == created_at,
        )
    )


async def send_call_push(user_ids: set[UUID], target: dict) -> None:
    """События звонка обрабатывает только нативный клиент Android с поддержкой звонков."""
    query = select(PushSubscription).where(
        PushSubscription.user_id.in_(user_ids),
        PushSubscription.expo_push_token.is_not(None),
        PushSubscription.android_calls.is_(True),
    )
    async with AsyncSessionLocal() as db:
        subscriptions = list(await db.scalars(query))
    if subscriptions:
        await _send_expo(subscriptions, target, call=True)


async def _send_expo(
    subscriptions: list[PushSubscription], target: dict, *, call: bool = False
) -> None:
    # Содержимое общих чатов и личных напоминаний остаётся внутри приложения.
    title, body = _EXPO_PREVIEWS.get(target.get("type"), ("Лентик", "Новое уведомление"))
    async with httpx.AsyncClient(timeout=10) as client:
        for start in range(0, len(subscriptions), 100):
            batch = subscriptions[start : start + 100]
            if call:
                # Экран звонка показывает сам Android-клиент. Имена он получает
                # после авторизованной проверки приглашения. У отзыва отдельный TTL.
                ttl = int(target["expiresAt"] / 1000 - time()) if "expiresAt" in target else 60
                if ttl <= 0:
                    return
                options = {"priority": "high", "ttl": ttl}
            else:
                options = {"title": title, "body": body, "channelId": _EXPO_CHANNEL}
            tickets = await _expo_post(
                client,
                "send",
                [
                    {
                        "to": sub.expo_push_token,
                        **options,
                        "data": {**target, "userId": str(sub.user_id)},
                    }
                    for sub in batch
                ],
            )
            if not isinstance(tickets, list) or len(tickets) != len(batch):
                if tickets is not None:
                    logger.warning("Expo Push: неожиданный список результатов отправки")
                continue
            now = datetime.now(timezone.utc)
            async with AsyncSessionLocal() as db:
                for sub, ticket in zip(batch, tickets, strict=True):
                    if not isinstance(ticket, dict):
                        continue
                    if _device_not_registered(ticket):
                        await _delete_expired_subscription(db, sub.id, sub.created_at)
                    elif ticket.get("status") == "ok" and isinstance(ticket.get("id"), str):
                        # Токен мог сменить владельца или быть удалён во время HTTP-запроса.
                        active_id = await db.scalar(
                            select(PushSubscription.id)
                            .where(
                                PushSubscription.id == sub.id,
                                PushSubscription.created_at == sub.created_at,
                            )
                            .with_for_update(read=True)
                        )
                        if active_id is not None:
                            await db.execute(
                                insert(ExpoPushReceipt)
                                .values(
                                    id=ticket["id"],
                                    subscription_id=active_id,
                                    subscription_created_at=sub.created_at,
                                    check_after=now + _RECEIPT_DELAY,
                                    expires_at=now + _RECEIPT_LIFETIME,
                                )
                                .on_conflict_do_nothing()
                            )
                await db.commit()


async def _check_expo_receipts() -> None:
    now = datetime.now(timezone.utc)
    async with AsyncSessionLocal() as db:
        await db.execute(delete(ExpoPushReceipt).where(ExpoPushReceipt.expires_at <= now))
        pending = (
            await db.scalars(
                select(ExpoPushReceipt)
                .where(ExpoPushReceipt.check_after <= now)
                .order_by(ExpoPushReceipt.check_after)
                .limit(1000)
                .with_for_update(skip_locked=True)
            )
        ).all()
        receipts = {
            row.id: (row.subscription_id, row.subscription_created_at) for row in pending
        }
        if receipts:
            await db.execute(
                update(ExpoPushReceipt)
                .where(ExpoPushReceipt.id.in_(receipts))
                .values(check_after=now + _RECEIPT_RETRY)
            )
        await db.commit()

    if not receipts:
        return
    async with httpx.AsyncClient(timeout=10) as client:
        results = await _expo_post(client, "getReceipts", {"ids": list(receipts)})
    if not isinstance(results, dict):
        return
    async with AsyncSessionLocal() as db:
        checked = []
        for receipt_id, (subscription_id, created_at) in receipts.items():
            result = results.get(receipt_id)
            if not isinstance(result, dict) or result.get("status") not in ("ok", "error"):
                continue
            if _device_not_registered(result):
                await _delete_expired_subscription(db, subscription_id, created_at)
            checked.append(receipt_id)
        if checked:
            await db.execute(delete(ExpoPushReceipt).where(ExpoPushReceipt.id.in_(checked)))
        await db.commit()


async def run_expo_receipt_scheduler() -> None:
    while True:
        try:
            await _check_expo_receipts()
        except Exception:
            logger.exception("Не удалось проверить результаты доставки Expo Push")
        await asyncio.sleep(15)


async def _send_web(subscriptions: list[PushSubscription], payload: dict) -> None:
    try:
        import pywebpush  # noqa: F401
    except ImportError:
        logger.warning("Для настроенного Web Push требуется pywebpush")
        return

    loop = asyncio.get_running_loop()
    results = await asyncio.gather(
        *(
            loop.run_in_executor(
                None,
                _send_one,
                {
                    "endpoint": sub.endpoint,
                    "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
                },
                payload,
            )
            for sub in subscriptions
        ),
        return_exceptions=True,
    )
    gone = [
        sub.endpoint
        for sub, result in zip(subscriptions, results, strict=True)
        if result in (404, 410)
    ]
    if gone:
        async with AsyncSessionLocal() as db:
            await db.execute(delete(PushSubscription).where(PushSubscription.endpoint.in_(gone)))
            await db.commit()


async def send_push_to_users(user_ids: Iterable[UUID], payload: dict) -> None:
    """Отправляет уведомления вне транзакции вызывающего диспетчера."""
    ids = list(dict.fromkeys(user_ids))
    if not ids:
        return
    web_enabled = is_push_enabled()
    mobile_target = payload.get("mobile")
    if not web_enabled and not mobile_target:
        return
    query = select(PushSubscription).where(PushSubscription.user_id.in_(ids))
    if not web_enabled:
        query = query.where(PushSubscription.expo_push_token.is_not(None))
    elif not mobile_target:
        query = query.where(PushSubscription.endpoint.is_not(None))
    async with AsyncSessionLocal() as db:
        subscriptions = (await db.scalars(query)).all()

    tasks = []
    expo = [sub for sub in subscriptions if sub.expo_push_token is not None]
    web = [sub for sub in subscriptions if sub.endpoint is not None]
    if mobile_target and expo:
        tasks.append(_send_expo(expo, mobile_target))
    if web_enabled and web:
        tasks.append(_send_web(web, {key: value for key, value in payload.items() if key != "mobile"}))
    for result in await asyncio.gather(*tasks, return_exceptions=True):
        if isinstance(result, Exception):
            logger.error("Не удалось отправить push-уведомления", exc_info=result)


async def notify_new_message(
    *,
    chat_id: UUID,
    family_id: UUID,
    is_18plus: bool,
    exclude_user_id: UUID,
    title: str,
    body: str,
) -> None:
    """Push о новом сообщении всем, кто видит этот чат, кроме автора.

    Открывает СОБСТВЕННУЮ сессию (как и `send_push_to_users`) — вызывается
    через `asyncio.create_task` сразу после ответа на запрос, чтобы доставка
    push не задерживала отправку сообщения; к моменту выполнения задачи
    сессия исходного запроса может быть уже закрыта.

    Получателей фильтруем по тем же правилам, что и на чтение (VIEW_CHANNEL,
    возрастной ценз 18+) — иначе push сам стал бы утечкой факта существования
    сообщения тем, кому чат не должен быть виден."""
    from app.services.roles import effective_permissions_for_chats

    async with AsyncSessionLocal() as db:
        recipients = await _recipients_with_view_access(
            db,
            family_id=family_id,
            target_id=chat_id,
            is_18plus=is_18plus,
            permissions_loader=effective_permissions_for_chats,
            exclude_user_id=exclude_user_id,
        )

    if recipients:
        await send_push_to_users(
            recipients,
            {
                "title": title,
                "body": body,
                "tag": f"chat-{chat_id}",
                "url": "/",
                "mobile": {"type": "chat", "familyId": str(family_id), "chatId": str(chat_id)},
            },
        )
