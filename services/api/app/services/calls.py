"""Голосовые звонки. В Redis храним только состав и состояние, без SDP и ICE."""

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from time import time
from typing import Literal
from uuid import UUID, uuid4
from weakref import WeakValueDictionary

from fastapi import WebSocket
from pydantic import BaseModel, ConfigDict, TypeAdapter
from pydantic.alias_generators import to_camel
from redis.exceptions import RedisError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.redis_client import get_redis
from app.db.session import AsyncSessionLocal
from app.models.chat import Chat
from app.models.message import Message
from app.models.user import User
from app.services.push import recipients_for_chat, send_call_push
from app.ws.manager import ws_manager

logger = logging.getLogger(__name__)

RING_SECONDS = 45
GRACE_SECONDS = 12
LIMIT = 6


class Participant(BaseModel):
    connection: str
    muted: bool = False
    disconnected: bool = False


class Invitation(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    type: Literal["incoming_call"] = "incoming_call"
    family_id: UUID
    user_id: UUID
    call_id: UUID
    chat_id: UUID
    chat_name: str
    caller_id: UUID
    caller_name: str
    expires_at: int


class Call(BaseModel):
    call_id: UUID
    chat_id: UUID
    chat_name: str
    started_at: float
    # В Redis могут ещё оставаться звонки прежней версии без caller_id.
    caller_id: UUID | None = None
    answered_at: float | None = None
    participants: dict[UUID, Participant] = {}
    invited: set[UUID] = set()

    @property
    def expires_at(self) -> int:
        return int((self.started_at + RING_SECONDS) * 1000)

    def can_answer(self, uid: UUID) -> bool:
        return (
            uid in self.invited
            and self.caller_id in self.participants
            and len(self.participants) < LIMIT
            and self.expires_at > time() * 1000
        )

    def event(self, kind: str, **extra) -> dict:
        return {
            "type": f"call:{kind}",
            "call_id": str(self.call_id),
            "chat_id": str(self.chat_id),
            "chat_name": self.chat_name,
            "started_at": self.answered_at or self.started_at,
            "answered": self.answered_at is not None,
            "participants": [
                {"user_id": str(uid), "muted": p.muted}
                for uid, p in self.participants.items()
            ],
            **extra,
        }


_registry = TypeAdapter(dict[UUID, Call])
_local: dict[UUID, dict[UUID, Call]] = {}
_locks: WeakValueDictionary = WeakValueDictionary()
_tasks: set[asyncio.Task] = set()


@asynccontextmanager
async def _state(fid: UUID, *, wait: float = 5):
    """Сериализуем переходы внутри семьи, включая одновременный start на разных узлах."""
    redis = await get_redis()
    key = f"lentik:calls:{fid}"
    lock = (
        redis.lock(key + ":lock", timeout=30, blocking_timeout=wait)
        if redis
        else _locks.setdefault(fid, asyncio.Lock())
    )
    async with lock:
        before = await redis.get(key) if redis else None
        calls = (
            _registry.validate_json(before or "{}") if redis else _local.get(fid, {})
        )
        yield calls
        if redis:
            # При сверке прав и пересылке сигналов состав обычно не меняется.
            after = _registry.dump_json(calls).decode() if calls else None
            if after == before:
                return
            if after:
                await redis.set(key, after, ex=86400)
            else:
                await redis.delete(key)
        elif calls:
            _local[fid] = calls
        else:
            _local.pop(fid, None)


async def _audience(
    fid: UUID,
    chat_id: UUID,
    candidate_ids: set[UUID] | None = None,
) -> tuple[str, list[UUID]]:
    async with AsyncSessionLocal() as db:
        chat = await db.get(Chat, chat_id)
        if not chat or chat.family_id != fid:
            return "", []
        users = await recipients_for_chat(db, chat, candidate_ids)
        return chat.name, users


async def active_list(fid: UUID, uid: UUID, ws: WebSocket):
    async with _state(fid) as calls:
        visible = []
        for call in list(calls.values()):
            users = await _refresh_call(fid, calls, call)
            if uid in users and call.participants:
                visible.append(call.event("state"))
        await ws.send_json({"type": "call:active_list", "calls": visible})


def _push(fid: UUID, call: Call, users: set[UUID], *, incoming: bool = False):
    if not users:
        return
    # Даже если Expo доставит приглашение после отзыва, в нём нет имён и чата.
    # Снимок получателей нельзя менять вместе с call.invited в фоновой задаче.
    data: dict[str, str | int] = {
        "type": "incoming_call" if incoming else "call_ended",
        "callId": str(call.call_id),
        "familyId": str(fid),
    }
    if incoming:
        data["expiresAt"] = call.expires_at
    _schedule(send_call_push(users.copy(), data))


def _dismiss(fid: UUID, call: Call, users: set[UUID]) -> set[UUID]:
    pending = call.invited.intersection(users)
    call.invited.difference_update(pending)
    _push(fid, call, pending)
    return pending


async def _decline(fid: UUID, call: Call, users: set[UUID]):
    """Снять приглашение на всех устройствах, оставив групповой разговор открытым."""
    pending = _dismiss(fid, call, users)
    if pending:
        await ws_manager.broadcast_to_family_users(
            fid, list(pending), {"type": "call:declined", "call_id": str(call.call_id)}
        )


async def invitation(
    db: AsyncSession, fid: UUID, cid: UUID, uid: UUID, *, decline: bool = False
) -> Invitation | None:
    """Проверяем права и актуальность под той же блокировкой, что и ответ по WS."""
    async with _state(fid) as calls:
        call = calls.get(cid)
        if not call or not call.caller_id or not call.can_answer(uid):
            return None
        chat = await db.get(Chat, call.chat_id)
        if not chat or chat.family_id != fid:
            return None
        allowed = await recipients_for_chat(db, chat, {uid, call.caller_id})
        if uid not in allowed or call.caller_id not in allowed:
            return None
        caller = await db.get(User, call.caller_id)
        if not caller or not call.can_answer(uid):
            return None
        if decline:
            await _decline(fid, call, {uid})
        return Invitation(
            family_id=fid,
            user_id=uid,
            call_id=cid,
            chat_id=chat.id,
            chat_name=chat.name,
            caller_id=caller.id,
            caller_name=caller.display_name,
            expires_at=call.expires_at,
        )


async def _end(fid, calls, call, users, reason):
    from app.routers.chats import _msg_to_dict

    await _cancel_invitations(fid, call, users)
    _dismiss(fid, call, call.invited)
    calls.pop(call.call_id)
    if call.answered_at is None:
        text = "Пропущенный звонок"
    else:
        minutes, seconds = divmod(max(0, int(time() - call.answered_at)), 60)
        text = f"Голосовой звонок · {minutes:02}:{seconds:02}"
    async with AsyncSessionLocal() as db:
        if await db.get(Chat, call.chat_id):
            msg = Message(
                chat_id=call.chat_id,
                author_id=None,
                text=text,
                system_event="call_missed"
                if call.answered_at is None
                else "call_ended",
            )
            db.add(msg)
            await db.flush()
            await db.refresh(msg, ["author"])
            payload = _msg_to_dict(msg)
            await db.commit()
            await ws_manager.broadcast_to_chat(
                call.chat_id, {"type": "new_message", "message": payload}
            )
    await ws_manager.broadcast_to_family_users(
        fid, users, call.event("ended", reason=reason)
    )


async def _leave(fid, calls, call, uid, users):
    del call.participants[uid]
    await ws_manager.broadcast_to_family_users(
        fid, users, call.event("participant_left", user_id=str(uid))
    )
    if not call.participants:
        await _end(fid, calls, call, users, "empty")
    elif uid == call.caller_id:
        await _decline(fid, call, call.invited)


async def _cancel_invitations(fid, call, users):
    # Приглашённые ещё не входят в participants. Им нужен только идентификатор
    # для остановки звонка, без нового состава и других данных закрытого чата.
    revoked = call.invited.difference(users)
    if revoked:
        await ws_manager.broadcast_to_family_users(
            fid, list(revoked), {"type": "call:ended", "call_id": str(call.call_id)}
        )
        _dismiss(fid, call, revoked)


async def _remove_revoked(fid, calls, call, users):
    """Исключаем всех сразу, чтобы в уведомлениях остался только актуальный состав."""
    await _cancel_invitations(fid, call, users)
    removed = call.participants.keys() - set(users)
    if not removed:
        return
    for uid in removed:
        del call.participants[uid]
    await ws_manager.broadcast_to_family_users(
        fid, list(removed), {"type": "call:ended", "call_id": str(call.call_id)}
    )
    if not call.participants:
        await _end(fid, calls, call, users, "access_revoked")
        return
    if call.caller_id in removed:
        await _decline(fid, call, call.invited)
    for uid in removed:
        await ws_manager.broadcast_to_family_users(
            fid, users, call.event("participant_left", user_id=str(uid))
        )


async def _refresh_call(fid: UUID, calls: dict[UUID, Call], call: Call) -> list[UUID]:
    _, users = await _audience(fid, call.chat_id)
    await _remove_revoked(fid, calls, call, users)
    return users


async def refresh_access(fid: UUID):
    """После коммита смены прав закрываем соединения, даже если WebRTC уже настроен."""
    # Долгую блокировку повторно обработает очередь, не задерживая HTTP-запрос.
    async with _state(fid, wait=0.2) as calls:
        for call in list(calls.values()):
            await _refresh_call(fid, calls, call)


async def check_connection(fid: UUID, uid: UUID, ws: WebSocket) -> None:
    """Резервная сверка активного звонка при изменениях вне обработчиков API."""
    cid = getattr(ws.state, "call_id", None)
    if not cid:
        return
    try:
        async with _state(fid, wait=0.2) as calls:
            call = calls.get(cid)
            if call:
                await _refresh_call(fid, calls, call)
            participant = call and call.participants.get(uid)
            if not participant or participant.connection != ws.state.call_connection:
                ws.state.call_id = None
    except RedisError:
        logger.warning("Повторим сверку звонка %s при следующем ping", cid)


async def _expire(fid, cid, uid=None, connection=None):
    await asyncio.sleep(GRACE_SECONDS if uid else RING_SECONDS)
    async with _state(fid) as calls:
        call = calls.get(cid)
        if not call:
            return
        if uid:
            participant = call.participants.get(uid)
            if (
                participant
                and participant.disconnected
                and participant.connection == connection
            ):
                _, users = await _audience(fid, call.chat_id)
                await _leave(fid, calls, call, uid, users)
        elif call.answered_at is None:
            _, users = await _audience(fid, call.chat_id)
            await _end(fid, calls, call, users, "timeout")
        else:
            await _decline(fid, call, call.invited)


def _schedule(job):
    def done(task):
        _tasks.discard(task)
        if not task.cancelled() and task.exception():
            logger.error("Ошибка фоновой задачи звонка", exc_info=task.exception())

    task = asyncio.create_task(job)
    _tasks.add(task)
    task.add_done_callback(done)


async def disconnect(fid, uid, ws):
    if not getattr(ws.state, "call_id", None):
        return
    async with _state(fid) as calls:
        call = calls.get(ws.state.call_id)
        participant = call and call.participants.get(uid)
        if participant and participant.connection == ws.state.call_connection:
            participant.disconnected = True
            _schedule(_expire(fid, call.call_id, uid, participant.connection))


async def handle(fid: UUID, uid: UUID, ws: WebSocket, raw: str):
    async def error(message):
        await ws.send_json({"type": "call:error", "message": message})

    if len(raw) > 65536:
        return await error("Слишком большое сообщение")
    try:
        cmd = json.loads(raw)
        kind = cmd.get("type") if isinstance(cmd, dict) else None
        if not isinstance(kind, str) or not kind.startswith("call:"):
            return
        key = UUID(str(cmd["chat_id" if kind == "call:start" else "call_id"]))
        if kind == "call:signal":
            target = UUID(str(cmd["target_user_id"]))
            data = cmd.get("data")
            if not isinstance(data, dict) or data.get("type") not in (
                "offer",
                "answer",
                "ice_candidate",
            ):
                raise ValueError
            if data["type"] == "ice_candidate":
                candidate = data.get("candidate")
                if not isinstance(candidate, dict) or not isinstance(
                    candidate.get("candidate"), str
                ):
                    raise ValueError
            elif not isinstance(data.get("sdp"), str):
                raise ValueError
    except (ValueError, KeyError, RecursionError):
        return await error("Некорректная команда звонка")

    connection = ws.state.call_connection
    async with _state(fid) as calls:
        if kind == "call:start":
            call = next((c for c in calls.values() if c.chat_id == key), None)
            chat_id = key
        else:
            call = calls.get(key)
            if not call:
                return await error("Звонок недоступен")
            chat_id = call.chat_id

        participant = call and call.participants.get(uid)
        if kind == "call:signal":
            peer = call.participants.get(target)
            if (
                not participant
                or participant.connection != connection
                or not peer
                or target == uid
            ):
                return await error("Участник недоступен")
            # Для ICE проверяем только пару, без обхода всей семьи на каждый пакет.
            _, allowed = await _audience(fid, chat_id, {uid, target})
            if len(allowed) != 2:
                await _refresh_call(fid, calls, call)
                return await error("Участник недоступен")
            return await ws_manager.broadcast_to_family_users(
                fid,
                [target],
                {
                    "type": kind,
                    "call_id": str(key),
                    "from_user_id": str(uid),
                    "data": data,
                },
                connection_id=peer.connection,
            )

        name, users = await _audience(fid, chat_id)
        if call:
            await _remove_revoked(fid, calls, call, users)
            if not call.participants:
                if kind != "call:start":
                    return await error("Звонок недоступен")
                call = None
        if uid not in users:
            return await error("Нет доступа к чату")
        if kind in ("call:start", "call:join"):
            if (
                kind == "call:join"
                and cmd.get("require_invitation") is True
                and not call.can_answer(uid)
            ):
                return await error("Приглашение больше не действует")
            if any(uid in c.participants and c is not call for c in calls.values()):
                return await error("Сначала завершите текущий звонок")
            if (
                participant
                and participant.connection != connection
                and not participant.disconnected
            ):
                return await error("Звонок уже открыт на другом устройстве")
            created = call is None
            if created:
                call = Call(
                    call_id=uuid4(),
                    chat_id=chat_id,
                    chat_name=name,
                    started_at=time(),
                    caller_id=uid,
                )
                calls[call.call_id] = call
                _schedule(_expire(fid, call.call_id))
            if not participant and len(call.participants) >= LIMIT:
                return await error("В звонке уже 6 участников")
            _dismiss(fid, call, {uid})
            call.participants[uid] = Participant(
                connection=connection, muted=cmd.get("muted") is True
            )
            ws.state.call_id = call.call_id
            if len(call.participants) > 1 and not call.answered_at:
                call.answered_at = time()
            await ws.send_json(
                call.event("joined", ice_servers=settings.ice_servers_json)
            )
            if created:
                others = [user for user in users if user != uid]
                call.invited.update(others)
                _push(fid, call, call.invited, incoming=True)
                await ws_manager.broadcast_to_family_users(
                    fid, others, call.event("incoming", from_user_id=str(uid))
                )
            else:
                # На остальных устройствах ответившего тоже надо остановить звонок.
                await ws_manager.broadcast_to_family_users(
                    fid,
                    users,
                    call.event("participant_joined", user_id=str(uid)),
                    exclude_connection_id=connection,
                )
                if len(call.participants) >= LIMIT:
                    await _decline(fid, call, call.invited)
        elif kind == "call:decline" and not participant:
            await _decline(fid, call, {uid})
        elif not participant or participant.connection != connection:
            return await error("Вы не участвуете в звонке")
        elif kind == "call:leave":
            await _leave(fid, calls, call, uid, users)
            ws.state.call_id = None
        elif kind == "call:mute" and isinstance(cmd.get("muted"), bool):
            participant.muted = cmd["muted"]
            await ws_manager.broadcast_to_family_users(
                fid,
                users,
                call.event(
                    "participant_muted", user_id=str(uid), muted=participant.muted
                ),
            )
        else:
            await error("Некорректная команда звонка")
