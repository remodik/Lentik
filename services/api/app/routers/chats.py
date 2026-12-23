import asyncio
import mimetypes
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from sqlalchemy import case, delete, func, select, tuple_
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.bot_deps import get_current_bot
from app.auth.deps import get_current_user
from app.core.file_signatures import enforce_safe_signature
from app.core.interactions import MODAL_REPLY_TTL_SECONDS, interaction_store
from app.core.permissions import Perm, has_perm
from app.core.rate_limit import chat_send_limiter
from app.core.storage import storage
from app.core.uploads import (
    ALLOWED_ATTACHMENT_EXT,
    DANGEROUS_CONTENT_TYPES,
    get_upload_root,
    resolve_upload_path,
)
from app.core.ws_security import authenticate_websocket
from app.db.deps import get_db
from app.db.session import AsyncSessionLocal
from app.models.chat import Chat
from app.models.membership import Membership
from app.models.message import Message
from app.models.message_read import MessageRead
from app.models.reaction import MessageReaction
from app.models.user import User
from app.schemas.bots import BotChatInfo, BotEditMessageRequest, BotSendMessageRequest
from app.schemas.chats import (
    EMOJI_PATTERN,
    ChatCreate,
    ChatPinRequest,
    ChatResponse,
    ChatUpdate,
    MessageCreate,
    MessageReactionCreate,
    MessageReadRequest,
    MessageResponse,
    MessageSearchResult,
    MessageUpdate,
    PinnedMessagePreview,
    ReactionSummary,
    ReaderInfo,
)
from app.schemas.components import (
    BotInteractionResponse,
    InteractionCreatedResponse,
    InteractionRequest,
    ModalSubmitRequest,
    dump_components,
    has_component,
)
from app.services.access_refresh import commit_access_change
from app.services.achievements import evaluate_achievements
from app.services.audit import log_action
from app.services.bans import is_banned_now
from app.services.moderation import enforce_message_content, get_settings
from app.services.push import notify_new_message, recipients_for_chat
from app.services.roles import (
    effective_permissions_for_chats,
    require_chat_perm,
    require_family_perm,
)
from app.ws.manager import ws_manager

router = APIRouter(prefix="/families/{family_id}/chats", tags=["chats"])

MENTION_RE = re.compile(r"@([\w_]+)")
EMOJI_RE = re.compile(EMOJI_PATTERN)
CHAT_UPLOAD_DIR = get_upload_root() / "chat_files"
MAX_ATTACHMENT_SIZE = 50 * 1024 * 1024
MAX_ATTACHMENTS_PER_MESSAGE = 8
MESSAGE_SEARCH_LIMIT = 30


def _presence_payload(
    family_id: UUID,
    user_id: UUID,
    is_online: bool,
    last_seen_at: datetime | None,
) -> dict:
    return {
        "type": "presence_update",
        "family_id": str(family_id),
        "user_id": str(user_id),
        "is_online": is_online,
        "last_seen_at": last_seen_at.isoformat() if last_seen_at else None,
    }


def _compact_preview_text(text: str) -> str:
    compact = " ".join(text.split())
    if not compact:
        return "Без текста"
    if len(compact) <= 120:
        return compact
    return f"{compact[:120]}…"


def _escape_like(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )


def _search_snippet(text: str, query: str, has_attachments: bool, max_len: int = 120) -> str:
    compact = " ".join(text.split())
    if not compact:
        return "Сообщение с вложением" if has_attachments else "Без текста"

    normalized_query = " ".join(query.split()).lower()
    if not normalized_query:
        if len(compact) <= max_len:
            return compact
        return f"{compact[:max_len]}…"

    compact_lower = compact.lower()
    index = compact_lower.find(normalized_query)
    if index == -1:
        if len(compact) <= max_len:
            return compact
        return f"{compact[:max_len]}…"

    start = max(0, index - 40)
    end = min(len(compact), index + len(normalized_query) + 56)
    snippet = compact[start:end]
    if start > 0:
        snippet = f"…{snippet}"
    if end < len(compact):
        snippet = f"{snippet}…"
    return snippet


def _chat_to_response(chat: Chat) -> ChatResponse:
    pinned_message = chat.pinned_message if chat.pinned_message_id else None
    if pinned_message and pinned_message.chat_id != chat.id:
        pinned_message = None

    pinned_preview: PinnedMessagePreview | None = None
    if pinned_message:
        pinned_preview = PinnedMessagePreview(
            preview_text=_compact_preview_text(pinned_message.text),
            author_display_name=(
                pinned_message.author.display_name if pinned_message.author else "Участник"
            ),
            created_at=pinned_message.created_at,
        )

    return ChatResponse(
        id=chat.id,
        family_id=chat.family_id,
        name=chat.name,
        description=chat.description,
        slow_mode_seconds=chat.slow_mode_seconds,
        is_18plus=chat.is_18plus,
        created_by=chat.created_by,
        pinned_message_id=chat.pinned_message_id,
        pinned_message=pinned_preview,
        encryption_protocol=chat.encryption_protocol,
        created_at=chat.created_at,
    )


def _chat_pin_update_payload(chat: Chat) -> dict:
    response = _chat_to_response(chat)
    return {
        "type": "chat_pin_updated",
        "chat_id": str(chat.id),
        "pinned_message_id": (
            str(response.pinned_message_id) if response.pinned_message_id else None
        ),
        "pinned_message": (
            response.pinned_message.model_dump(mode="json")
            if response.pinned_message
            else None
        ),
    }


async def _load_chat_with_pin(
    db: AsyncSession,
    family_id: UUID,
    chat_id: UUID,
) -> Chat | None:
    return await db.scalar(
        select(Chat)
        .where(Chat.id == chat_id, Chat.family_id == family_id)
        .options(selectinload(Chat.pinned_message).selectinload(Message.author))
    )


async def _require_member(family_id: UUID, user: User, db: AsyncSession) -> Membership:
    m = await db.scalar(
        select(Membership).where(
            Membership.family_id == family_id,
            Membership.user_id == user.id,
        )
    )
    if not m:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a family member")
    return m


def _user_age_years(user: User) -> int | None:
    """Возраст пользователя в полных годах. Возвращает None, если birthday не задан."""
    if not user.birthday:
        return None
    today = datetime.now(timezone.utc).date()
    bd = user.birthday
    age = today.year - bd.year - (
        (today.month, today.day) < (bd.month, bd.day)
    )
    return max(0, age)


def _ensure_age_gate(chat: Chat, user: User) -> None:
    """Проверка возрастного ограничения 18+. Бросает 403 если не подходит."""
    if not chat.is_18plus:
        return
    age = _user_age_years(user)
    if age is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Этот чат — 18+. Заполните дату рождения в профиле.",
        )
    if age < 18:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Этот чат — 18+. Доступ запрещён.",
        )


async def _ensure_18plus_perm(
    chat: Chat,
    membership: Membership,
    db: AsyncSession,
) -> None:
    """Проверка права ACCESS_18PLUS для 18+ чатов. Owner шунтирует."""
    if not chat.is_18plus or membership.role.value == "owner":
        return
    from app.core.permissions import Perm, has_perm
    from app.services.roles import effective_permissions

    bits = await effective_permissions(db, membership.id)
    if not has_perm(bits, Perm.ACCESS_18PLUS):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="У вашей роли нет права доступа к контенту 18+.",
        )


async def _enforce_slow_mode(
    chat: Chat,
    user: User,
    membership: Membership,
    db: AsyncSession,
) -> None:
    """Возвращает 429 если slow-mode активен и от пользователя недавно было сообщение.

    Владелец семьи slow-mode игнорирует.
    """
    if not chat.slow_mode_seconds or chat.slow_mode_seconds <= 0:
        return
    if membership.role == "owner":
        return

    last = await db.scalar(
        select(Message)
        .where(Message.chat_id == chat.id, Message.author_id == user.id)
        .order_by(Message.created_at.desc())
        .limit(1)
    )
    if not last:
        return

    now = datetime.now(timezone.utc)
    elapsed = (now - last.created_at).total_seconds()
    remaining = int(chat.slow_mode_seconds - elapsed)
    if remaining > 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Медленный режим: подождите ещё {remaining} с перед следующим сообщением."
            ),
            headers={"Retry-After": str(remaining)},
        )


def _validate_attachment_type(original_name: str, content_type: str | None) -> str:
    """Проверяет расширение и заявленный content-type вложения (CWE-79/434).

    Возвращает нормализованное (lower) расширение с точкой или кидает 415.
    Не доверяет одному источнику: и расширение, и content-type должны быть
    безопасны.
    """
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_ATTACHMENT_EXT:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Тип файла «{ext or original_name}» не поддерживается.",
        )
    declared = (content_type or "").split(";")[0].strip().lower()
    if declared in DANGEROUS_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Недопустимый тип содержимого вложения.",
        )
    return ext


def _parse_mentions(text: str) -> list[str]:
    return list(set(MENTION_RE.findall(text)))


_PUSH_PREVIEW_LEN = 120


def _push_preview(text: str) -> str:
    text = " ".join(text.split())
    if len(text) <= _PUSH_PREVIEW_LEN:
        return text
    return text[:_PUSH_PREVIEW_LEN].rstrip() + "…"


def _schedule_message_push(
    *,
    chat: Chat,
    family_id: UUID,
    author_id: UUID,
    body: str,
) -> None:
    """Не блокирует ответ — доставка push идёт в фоне (см. notify_new_message)."""
    asyncio.create_task(
        notify_new_message(
            chat_id=chat.id,
            family_id=family_id,
            is_18plus=chat.is_18plus,
            exclude_user_id=author_id,
            title=chat.name,
            body=body,
        )
    )


def _attachment_kind(content_type: str | None, file_name: str) -> str:
    guessed = mimetypes.guess_type(file_name)[0]
    mime = (content_type or guessed or "").lower()
    if mime.startswith("image/"):
        return "image"
    if mime.startswith("video/"):
        return "video"
    return "file"


def _reaction_summaries(msg: Message) -> list[ReactionSummary]:
    state = sa_inspect(msg)
    if "reactions" in state.unloaded:
        return []

    grouped: dict[str, list[str]] = {}
    for reaction in msg.reactions or []:
        grouped.setdefault(reaction.emoji, []).append(str(reaction.user_id))

    return [
        ReactionSummary(emoji=emoji, count=len(user_ids), user_ids=user_ids)
        for emoji, user_ids in grouped.items()
    ]


def _reader_infos(msg: Message) -> list[ReaderInfo]:
    state = sa_inspect(msg)
    if "reads" in state.unloaded:
        return []

    reads = sorted((msg.reads or []), key=lambda item: item.read_at)
    readers: list[ReaderInfo] = []
    for read in reads:
        read_state = sa_inspect(read)
        user = None if "user" in read_state.unloaded else read.user
        readers.append(
            ReaderInfo(
                user_id=str(read.user_id),
                display_name=user.display_name if user else "Участник",
                avatar_url=user.avatar_url if user else None,
            )
        )
    return readers


def _msg_to_dict(msg: Message) -> dict:
    reactions = _reaction_summaries(msg)
    readers = _reader_infos(msg)
    return {
        "id": str(msg.id),
        "chat_id": str(msg.chat_id),
        "system_event": msg.system_event,
        "author_id": str(msg.author_id) if msg.author_id else None,
        "author_username": msg.author.username if msg.author else None,
        "author_display_name": msg.author.display_name if msg.author else None,
        "author_avatar_url": msg.author.avatar_url if msg.author else None,
        "text": msg.text,
        "edited": msg.edited,
        "reply_to_id": str(msg.reply_to_id) if msg.reply_to_id else None,
        "mentions": msg.mentions or [],
        "attachments": msg.attachments or [],
        "components": msg.components or [],
        "reactions": [reaction.model_dump() for reaction in reactions],
        "readers": [reader.model_dump() for reader in readers],
        "created_at": msg.created_at.isoformat(),
    }


def _msg_response(msg: Message, display_name: str | None = None) -> MessageResponse:
    return MessageResponse(
        id=msg.id,
        chat_id=msg.chat_id,
        system_event=msg.system_event,
        author_id=msg.author_id,
        author_username=msg.author.username if msg.author else None,
        author_display_name=display_name or (msg.author.display_name if msg.author else None),
        author_avatar_url=msg.author.avatar_url if msg.author else None,
        text=msg.text,
        edited=msg.edited,
        reply_to_id=msg.reply_to_id,
        mentions=msg.mentions or [],
        attachments=msg.attachments or [],
        components=msg.components or [],
        reactions=_reaction_summaries(msg),
        readers=_reader_infos(msg),
        created_at=msg.created_at,
    )


@router.get("", response_model=list[ChatResponse])
async def list_chats(
    family_id: UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    chats = (
        await db.scalars(
            select(Chat)
            .where(Chat.family_id == family_id)
            .options(selectinload(Chat.pinned_message).selectinload(Message.author))
        )
    ).all()
    # Скрываем чаты, на которые у участника снят VIEW_CHANNEL (owner видит все).
    perms = await effective_permissions_for_chats(db, m, [c.id for c in chats])
    return [
        _chat_to_response(chat)
        for chat in chats
        if has_perm(perms.get(chat.id, 0), Perm.VIEW_CHANNEL)
    ]


@router.post("", response_model=ChatResponse, status_code=status.HTTP_201_CREATED)
async def create_chat(
    family_id: UUID,
    body: ChatCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    await require_family_perm(db, m, Perm.MANAGE_CHANNELS)

    # Дефолтный слоумод из настроек модерации, если явно не задан.
    slow_mode = body.slow_mode_seconds
    if not slow_mode:
        mod = await get_settings(db, family_id)
        if mod and mod.slowmode_default_seconds:
            slow_mode = mod.slowmode_default_seconds

    chat = Chat(
        family_id=family_id,
        name=body.name,
        description=body.description,
        slow_mode_seconds=slow_mode,
        is_18plus=body.is_18plus,
        created_by=user.id,
        # Протокол фиксируется навсегда: ChatUpdate его не содержит, историю
        # между режимами конвертировать нельзя.
        encryption_protocol=body.encryption_protocol,
    )
    db.add(chat)
    await db.flush()
    await log_action(
        db,
        family_id=family_id,
        actor_id=user.id,
        action="chat.created",
        target_type="chat",
        target_id=chat.id,
        metadata={
            "name": chat.name,
            "is_18plus": chat.is_18plus,
            "encryption_protocol": chat.encryption_protocol,
        },
    )
    await db.commit()
    loaded_chat = await _load_chat_with_pin(db, family_id, chat.id)
    if not loaded_chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    return _chat_to_response(loaded_chat)


@router.patch("/{chat_id}", response_model=ChatResponse)
async def update_chat(
    family_id: UUID,
    chat_id: UUID,
    body: ChatUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    await require_chat_perm(db, m, chat_id, Perm.MANAGE_CHANNELS)

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")

    updated = body.model_fields_set
    changes: dict[str, dict] = {}
    if "name" in updated and body.name is not None and body.name != chat.name:
        changes["name"] = {"from": chat.name, "to": body.name}
        chat.name = body.name
    if "description" in updated and body.description != chat.description:
        changes["description"] = {"from": chat.description, "to": body.description}
        chat.description = body.description
    if (
        "slow_mode_seconds" in updated
        and body.slow_mode_seconds is not None
        and body.slow_mode_seconds != chat.slow_mode_seconds
    ):
        changes["slow_mode_seconds"] = {
            "from": chat.slow_mode_seconds,
            "to": body.slow_mode_seconds,
        }
        chat.slow_mode_seconds = body.slow_mode_seconds
    if (
        "is_18plus" in updated
        and body.is_18plus is not None
        and body.is_18plus != chat.is_18plus
    ):
        changes["is_18plus"] = {"from": chat.is_18plus, "to": body.is_18plus}
        chat.is_18plus = body.is_18plus

    if changes:
        await log_action(
            db,
            family_id=family_id,
            actor_id=user.id,
            action="chat.updated",
            target_type="chat",
            target_id=chat_id,
            metadata={"name": chat.name, "changes": changes},
        )
    if "is_18plus" in changes:
        await commit_access_change(db, family_id)
    else:
        await db.commit()

    loaded = await _load_chat_with_pin(db, family_id, chat_id)
    if not loaded:
        raise HTTPException(status_code=404, detail="Chat not found")

    response = _chat_to_response(loaded)
    await ws_manager.broadcast_to_family_users(
        family_id,
        await recipients_for_chat(db, loaded),
        {
            "type": "chat_settings_updated",
            "chat_id": str(chat_id),
            "name": response.name,
            "description": response.description,
            "slow_mode_seconds": response.slow_mode_seconds,
            "is_18plus": response.is_18plus,
        },
    )
    return response


@router.post("/{chat_id}/pin", response_model=ChatResponse)
async def pin_message(
    family_id: UUID,
    chat_id: UUID,
    body: ChatPinRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    await require_chat_perm(db, m, chat_id, Perm.MANAGE_MESSAGES)

    chat = await _load_chat_with_pin(db, family_id, chat_id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    message = await db.scalar(select(Message).where(Message.id == body.message_id))
    if not message or message.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")

    chat.pinned_message_id = message.id
    await log_action(
        db,
        family_id=family_id,
        actor_id=user.id,
        action="chat.pinned",
        target_type="message",
        target_id=message.id,
        metadata={"chat_id": str(chat_id)},
    )
    await db.commit()

    updated_chat = await _load_chat_with_pin(db, family_id, chat_id)
    if not updated_chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    await ws_manager.broadcast_to_chat(chat_id, _chat_pin_update_payload(updated_chat))
    return _chat_to_response(updated_chat)


@router.delete("/{chat_id}/pin", response_model=ChatResponse)
async def unpin_message(
    family_id: UUID,
    chat_id: UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    await require_chat_perm(db, m, chat_id, Perm.MANAGE_MESSAGES)

    chat = await _load_chat_with_pin(db, family_id, chat_id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    if chat.pinned_message_id is None:
        return _chat_to_response(chat)

    prev_pinned = chat.pinned_message_id
    chat.pinned_message_id = None
    await log_action(
        db,
        family_id=family_id,
        actor_id=user.id,
        action="chat.unpinned",
        target_type="message",
        target_id=prev_pinned,
        metadata={"chat_id": str(chat_id)},
    )
    await db.commit()

    updated_chat = await _load_chat_with_pin(db, family_id, chat_id)
    if not updated_chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    await ws_manager.broadcast_to_chat(chat_id, _chat_pin_update_payload(updated_chat))
    return _chat_to_response(updated_chat)


@router.delete("/{chat_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_chat(
    family_id: UUID,
    chat_id: UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    await require_chat_perm(db, m, chat_id, Perm.MANAGE_CHANNELS)

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")

    await log_action(
        db,
        family_id=family_id,
        actor_id=user.id,
        action="chat.deleted",
        target_type="chat",
        target_id=chat.id,
        metadata={"name": chat.name},
    )
    await db.delete(chat)
    await commit_access_change(db, family_id)


async def _load_messages_page(
    db: AsyncSession,
    chat_id: UUID,
    limit: int,
    before_id: UUID | None,
) -> list[Message]:
    """Страница сообщений чата в хронологическом порядke (старые → новые).

    Keyset-пагинация по составному курсору (created_at, id): при совпадении
    created_at (сообщения в одну микросекунду) сортировка по одному только
    времени недетерминирована, а строгий `created_at < anchor.created_at`
    выкидывал все сообщения с временем анкора разом — часть истории терялась
    при подгрузке. id как второй ключ делает границу и порядок однозначными.
    """
    query = (
        select(Message)
        .where(Message.chat_id == chat_id)
        .options(
            selectinload(Message.author),
            selectinload(Message.reactions),
            selectinload(Message.reads).selectinload(MessageRead.user),
        )
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(limit)
    )
    if before_id:
        anchor = (
            await db.execute(
                select(Message.created_at, Message.id).where(
                    Message.id == before_id,
                    Message.chat_id == chat_id,
                )
            )
        ).first()
        if anchor:
            query = query.where(
                tuple_(Message.created_at, Message.id)
                < tuple_(anchor.created_at, anchor.id)
            )

    result = await db.scalars(query)
    return list(reversed(result.all()))


@router.get("/{chat_id}/messages", response_model=list[MessageResponse])
async def get_messages(
    family_id: UUID,
    chat_id: UUID,
    limit: int = Query(default=50, ge=1, le=100),
    before_id: UUID | None = None,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")
    # Доступ к чату (VIEW_CHANNEL) и к его истории (READ_HISTORY).
    await require_chat_perm(db, m, chat_id, Perm.VIEW_CHANNEL, Perm.READ_HISTORY)
    _ensure_age_gate(chat, user)
    await _ensure_18plus_perm(chat, m, db)

    messages = await _load_messages_page(db, chat_id, limit, before_id)
    return [_msg_response(m) for m in messages]


@router.get("/{chat_id}/messages/search", response_model=list[MessageSearchResult])
async def search_messages(
    family_id: UUID,
    chat_id: UUID,
    q: str = Query(..., min_length=1, max_length=120),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)

    chat = await db.scalar(
        select(Chat).where(Chat.id == chat_id, Chat.family_id == family_id)
    )
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    # Поиск по истории чата требует видимости и доступа к истории.
    await require_chat_perm(db, m, chat_id, Perm.VIEW_CHANNEL, Perm.READ_HISTORY)

    # По шифротексту искать нечего: поиск в E2E-чатах возможен только локально
    # на клиенте, по расшифрованной им истории.
    if chat.encryption_protocol:
        return []

    normalized_query = " ".join(q.split()).strip()
    if len(normalized_query) == 0:
        return []

    escaped_query = _escape_like(normalized_query)
    pattern = f"%{escaped_query}%"
    lowered_text = func.lower(func.coalesce(Message.text, ""))
    lowered_query = normalized_query.lower()
    rank = case(
        (lowered_text == lowered_query, 0),
        (lowered_text.like(f"{lowered_query}%", escape="\\"), 1),
        else_=2,
    )
    match_pos = func.strpos(lowered_text, lowered_query)

    result = await db.scalars(
        select(Message)
        .where(
            Message.chat_id == chat_id,
            Message.text.ilike(pattern, escape="\\"),
        )
        .options(selectinload(Message.author))
        .order_by(rank.asc(), match_pos.asc(), Message.created_at.desc())
        .limit(MESSAGE_SEARCH_LIMIT)
    )

    rows = result.all()
    return [
        MessageSearchResult(
            id=message.id,
            author_display_name=message.author.display_name if message.author else None,
            snippet=_search_snippet(
                message.text,
                normalized_query,
                bool(message.attachments),
            ),
            created_at=message.created_at,
            has_attachments=bool(message.attachments),
            is_empty=not bool((message.text or "").strip()),
        )
        for message in rows
    ]


@router.post("/{chat_id}/messages/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_messages_read(
    family_id: UUID,
    chat_id: UUID,
    body: MessageReadRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)

    if not body.message_ids:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    chat = await db.scalar(select(Chat).where(Chat.id == chat_id, Chat.family_id == family_id))
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    # Отмечать прочитанным можно только в чате, который участнику виден и чья
    # история ему доступна — иначе через этот эндпоинт можно зондировать
    # существование message_id в скрытом чате и слать в него read-события.
    await require_chat_perm(db, m, chat_id, Perm.VIEW_CHANNEL, Perm.READ_HISTORY)

    unique_ids = list(dict.fromkeys(body.message_ids))
    existing_ids = set(
        (
            await db.scalars(
                select(Message.id).where(
                    Message.chat_id == chat_id,
                    Message.id.in_(unique_ids),
                )
            )
        ).all()
    )
    valid_ids = [message_id for message_id in unique_ids if message_id in existing_ids]
    if not valid_ids:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    already_read_ids = set(
        (
            await db.scalars(
                select(MessageRead.message_id).where(
                    MessageRead.user_id == user.id,
                    MessageRead.message_id.in_(valid_ids),
                )
            )
        ).all()
    )
    to_insert = [message_id for message_id in valid_ids if message_id not in already_read_ids]
    if not to_insert:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    await db.execute(
        pg_insert(MessageRead)
        .values(
            [{"message_id": message_id, "user_id": user.id} for message_id in to_insert]
        )
        .on_conflict_do_nothing(index_elements=["message_id", "user_id"])
    )
    await db.commit()

    await ws_manager.broadcast_to_chat(
        chat_id,
        {
            "type": "messages_read",
            "user_id": str(user.id),
            "user_display_name": user.display_name,
            "message_ids": [str(message_id) for message_id in to_insert],
        },
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _check_reply(db: AsyncSession, chat_id: UUID, reply_to_id: UUID | None) -> None:
    if reply_to_id is None:
        return
    original = await db.scalar(
        select(Message.id).where(Message.id == reply_to_id, Message.chat_id == chat_id)
    )
    if original is None:
        raise HTTPException(status_code=404, detail="Сообщение для ответа больше недоступно.")


@router.post("/{chat_id}/messages", response_model=MessageResponse, status_code=status.HTTP_201_CREATED)
async def send_message(
    family_id: UUID,
    chat_id: UUID,
    body: MessageCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    membership = await _require_member(family_id, user, db)
    await chat_send_limiter.enforce(str(user.id))

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")

    _ensure_age_gate(chat, user)
    await _ensure_18plus_perm(chat, membership, db)
    await require_chat_perm(db, membership, chat_id, Perm.VIEW_CHANNEL, Perm.SEND_MESSAGES)
    await _enforce_slow_mode(chat, user, membership, db)

    await _check_reply(db, chat_id, body.reply_to_id)
    if chat.encryption_protocol:
        # E2E-чат: text — непрозрачный конверт (см. EncryptedEnvelope на
        # клиенте). Сервер НЕ МОЖЕТ его прочитать, поэтому модерация и парсинг
        # упоминаний здесь не выполняются — это гарантия E2E, а не упущение.
        mentions: list[str] = []
    else:
        if len(body.text) > 4000:
            raise HTTPException(status_code=400, detail="Text too long (max 4000)")
        enforce_message_content(await get_settings(db, family_id), body.text)
        mentions = _parse_mentions(body.text)

    msg = Message(
        chat_id=chat_id,
        author_id=user.id,
        text=body.text,
        reply_to_id=body.reply_to_id,
        mentions=mentions,
    )
    db.add(msg)
    await db.flush()
    await db.refresh(msg, ["author"])
    await evaluate_achievements(db, family_id, user.id, metric="messages")
    await db.commit()

    msg_dict = _msg_to_dict(msg)
    await ws_manager.broadcast_to_chat(chat_id, {"type": "new_message", "message": msg_dict})

    if mentions:
        await ws_manager.broadcast_to_family_users(
            family_id,
            await recipients_for_chat(db, chat),
            {
                "type": "mention",
                "from": user.display_name,
                "chat_id": str(chat_id),
                "chat_name": chat.name,
                "text": body.text[:100],
                "mentions": mentions,
            },
        )

    push_body = (
        "Новое сообщение"
        if chat.encryption_protocol
        else f"{user.display_name}: {_push_preview(body.text)}"
    )
    _schedule_message_push(chat=chat, family_id=family_id, author_id=user.id, body=push_body)

    return _msg_response(msg, user.display_name)


@router.post("/{chat_id}/messages/attachments", response_model=MessageResponse, status_code=status.HTTP_201_CREATED)
async def send_message_with_attachments(
    family_id: UUID,
    chat_id: UUID,
    files: list[UploadFile] = File(...),
    text: str | None = Form(default=None),
    reply_to_id: UUID | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    membership = await _require_member(family_id, user, db)
    await chat_send_limiter.enforce(str(user.id))

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")

    _ensure_age_gate(chat, user)
    await _ensure_18plus_perm(chat, membership, db)
    await require_chat_perm(
        db, membership, chat_id,
        Perm.VIEW_CHANNEL, Perm.SEND_MESSAGES, Perm.ATTACH_FILES,
    )
    await _enforce_slow_mode(chat, user, membership, db)

    # Файлы сохраняются в сторадже открытыми — их отправка в E2E-чат молча
    # сломала бы гарантию шифрования. До появления шифрования вложений — 400.
    if chat.encryption_protocol:
        raise HTTPException(
            status_code=400, detail="Вложения пока не поддерживаются в E2E-чатах"
        )

    await _check_reply(db, chat_id, reply_to_id)
    clean_files = [f for f in files if f.filename]
    if not clean_files:
        raise HTTPException(status_code=400, detail="No files provided")
    if len(clean_files) > MAX_ATTACHMENTS_PER_MESSAGE:
        raise HTTPException(
            status_code=400,
            detail=f"Too many files. Maximum: {MAX_ATTACHMENTS_PER_MESSAGE}",
        )

    body_text = (text or "").strip()
    if len(body_text) > 4000:
        raise HTTPException(status_code=400, detail="Text too long (max 4000)")

    enforce_message_content(await get_settings(db, family_id), body_text)

    attachments: list[dict] = []
    for upload in clean_files:
        original_name = upload.filename or "file"
        # Сначала валидируем тип — отклоняем html/svg/неизвестное до записи на диск.
        ext = _validate_attachment_type(original_name, upload.content_type)

        payload = await upload.read()
        if len(payload) > MAX_ATTACHMENT_SIZE:
            raise HTTPException(
                status_code=413,
                detail=f"Файл «{upload.filename}» слишком большой (макс. 50 МБ)",
            )
        # Содержимое должно соответствовать расширению — отсекаем замаскированные
        # файлы (например, HTML/скрипт с расширением картинки) до записи на диск.
        enforce_safe_signature(ext, payload)

        stored_name = f"{uuid.uuid4()}{ext}"
        try:
            await storage.save(
                f"chat_files/{chat_id}/{stored_name}", payload, upload.content_type
            )
        except OSError as exc:
            raise HTTPException(
                status_code=500,
                detail="Failed to save attachment",
            ) from exc

        attachments.append(
            {
                "kind": _attachment_kind(upload.content_type, original_name),
                "url": f"/static/uploads/chat_files/{chat_id}/{stored_name}",
                "file_name": original_name,
                "file_size": len(payload),
                "content_type": upload.content_type,
            }
        )

    mentions = _parse_mentions(body_text) if body_text else []

    msg = Message(
        chat_id=chat_id,
        author_id=user.id,
        text=body_text,
        reply_to_id=reply_to_id,
        mentions=mentions,
        attachments=attachments,
    )
    db.add(msg)
    await db.flush()
    await db.refresh(msg, ["author"])
    await evaluate_achievements(db, family_id, user.id, metric="messages")
    await db.commit()

    msg_dict = _msg_to_dict(msg)
    await ws_manager.broadcast_to_chat(chat_id, {"type": "new_message", "message": msg_dict})

    if mentions:
        await ws_manager.broadcast_to_family_users(
            family_id,
            await recipients_for_chat(db, chat),
            {
                "type": "mention",
                "from": user.display_name,
                "chat_id": str(chat_id),
                "chat_name": chat.name,
                "text": body_text[:100],
                "mentions": mentions,
            },
        )

    attachment_preview = "📎 Вложение" if len(attachments) == 1 else f"📎 Вложения ({len(attachments)})"
    push_body = f"{user.display_name}: {_push_preview(body_text) if body_text else attachment_preview}"
    _schedule_message_push(chat=chat, family_id=family_id, author_id=user.id, body=push_body)

    return _msg_response(msg, user.display_name)



MAX_VOICE_SIZE = 10 * 1024 * 1024  # 10 MB


@router.post("/{chat_id}/messages/voice", response_model=MessageResponse, status_code=status.HTTP_201_CREATED)
async def send_voice_message(
    family_id: UUID,
    chat_id: UUID,
    file: UploadFile = File(...),
    reply_to_id: UUID | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    membership = await _require_member(family_id, user, db)
    await chat_send_limiter.enforce(str(user.id))

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")

    _ensure_age_gate(chat, user)
    await _ensure_18plus_perm(chat, membership, db)
    await require_chat_perm(db, membership, chat_id, Perm.VIEW_CHANNEL, Perm.SEND_VOICE)
    await _enforce_slow_mode(chat, user, membership, db)

    # Как и вложения: голосовые лежат в сторадже открытыми — в E2E-чатах запрещены.
    if chat.encryption_protocol:
        raise HTTPException(
            status_code=400, detail="Голосовые пока не поддерживаются в E2E-чатах"
        )

    await _check_reply(db, chat_id, reply_to_id)
    # Мобильный диктофон записывает AAC в M4A, браузеры также используют WebM и Ogg.
    declared = (file.content_type or "").split(";")[0].strip().lower()
    if declared in DANGEROUS_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Недопустимый тип содержимого голосового сообщения.",
        )
    if declared and not declared.startswith("audio/"):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Голосовое сообщение должно быть аудио.",
        )

    payload = await file.read()
    if len(payload) > MAX_VOICE_SIZE:
        raise HTTPException(status_code=413, detail="Голосовое сообщение слишком большое (макс. 10 МБ)")

    if declared in {"audio/mp4", "audio/x-m4a", "audio/m4a"}:
        ext, content_type = ".m4a", "audio/mp4"
    elif declared == "audio/ogg":
        ext, content_type = ".ogg", "audio/ogg"
    else:
        ext, content_type = ".webm", "audio/webm"
    enforce_safe_signature(ext, payload)
    stored_name = f"voice_{uuid.uuid4()}{ext}"
    try:
        await storage.save(
            f"chat_files/{chat_id}/{stored_name}",
            payload,
            content_type,
        )
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Failed to save voice message") from exc

    attachment = {
        "kind": "voice",
        "url": f"/static/uploads/chat_files/{chat_id}/{stored_name}",
        "file_name": stored_name,
        "file_size": len(payload),
        "content_type": content_type,
    }

    msg = Message(
        chat_id=chat_id,
        author_id=user.id,
        text="",
        reply_to_id=reply_to_id,
        attachments=[attachment],
    )
    db.add(msg)
    await db.flush()
    await db.refresh(msg, ["author"])
    await evaluate_achievements(db, family_id, user.id, metric="messages")
    await db.commit()

    msg_dict = _msg_to_dict(msg)
    await ws_manager.broadcast_to_chat(chat_id, {"type": "new_message", "message": msg_dict})

    push_body = f"{user.display_name}: 🎤 Голосовое сообщение"
    _schedule_message_push(chat=chat, family_id=family_id, author_id=user.id, body=push_body)

    return _msg_response(msg, user.display_name)

@router.patch("/{chat_id}/messages/{message_id}", response_model=MessageResponse)
async def edit_message(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    body: MessageUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)

    msg = await db.scalar(
        select(Message).where(Message.id == message_id).options(
            selectinload(Message.author),
            selectinload(Message.reactions),
            selectinload(Message.reads).selectinload(MessageRead.user),
        )
    )
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")

    is_own = msg.author_id == user.id
    # Свои: MANAGE_OWN_MESSAGES; чужие: MANAGE_MESSAGES.
    await require_chat_perm(
        db, m, chat_id,
        Perm.MANAGE_OWN_MESSAGES if is_own else Perm.MANAGE_MESSAGES,
    )

    chat = await db.get(Chat, chat_id)
    is_encrypted = bool(chat and chat.encryption_protocol)

    if is_encrypted:
        # Чужой E2E-конверт модератор может только испортить: валидный
        # шифротекст автора не воспроизводим ни сервером, ни модератором.
        if not is_own:
            raise HTTPException(
                status_code=403,
                detail="В E2E-чате нельзя редактировать чужие сообщения",
            )
    else:
        if len(body.text) > 4000:
            raise HTTPException(status_code=400, detail="Text too long (max 4000)")
        # Модерация применяется и на редактирование — иначе стоп-слова/лимит длины
        # обходятся: отправил безобидное, потом отредактировал в запрещённое.
        enforce_message_content(await get_settings(db, family_id), body.text)

    if not is_own:
        await log_action(
            db,
            family_id=family_id,
            actor_id=user.id,
            action="message.edited_by_moderator",
            target_type="message",
            target_id=message_id,
            metadata={
                "chat_id": str(chat_id),
                "author_name": msg.author.display_name if msg.author else None,
                "old_text": (msg.text or "")[:120],
                "new_text": (body.text or "")[:120],
            },
        )

    msg.text = body.text
    msg.edited = True
    msg.mentions = [] if is_encrypted else _parse_mentions(body.text)
    await db.commit()

    await ws_manager.broadcast_to_chat(
        chat_id,
        {"type": "message_edited", "message": {"id": str(msg.id), "text": msg.text, "edited": True}},
    )
    return _msg_response(msg)


@router.delete("/{chat_id}/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_message(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)

    chat = await _load_chat_with_pin(db, family_id, chat_id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    msg = await db.get(Message, message_id)
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")

    is_own = msg.author_id == user.id
    await require_chat_perm(
        db, m, chat_id,
        Perm.MANAGE_OWN_MESSAGES if is_own else Perm.MANAGE_MESSAGES,
    )

    if not is_own:
        author = await db.get(User, msg.author_id) if msg.author_id else None
        await log_action(
            db,
            family_id=family_id,
            actor_id=user.id,
            action="message.deleted_by_moderator",
            target_type="message",
            target_id=message_id,
            metadata={
                "chat_id": str(chat_id),
                "chat_name": chat.name,
                "author_name": author.display_name if author else None,
                "text": (msg.text or "")[:120],
                "had_attachments": bool(msg.attachments),
            },
        )

    was_pinned = chat.pinned_message_id == message_id
    if was_pinned:
        chat.pinned_message_id = None

    for item in msg.attachments or []:
        if not isinstance(item, dict):
            continue
        await storage.delete_by_url(item.get("url"))

    await db.delete(msg)
    await db.commit()

    await ws_manager.broadcast_to_chat(
        chat_id,
        {"type": "message_deleted", "message_id": str(message_id)},
    )
    if was_pinned:
        await ws_manager.broadcast_to_chat(chat_id, _chat_pin_update_payload(chat))


async def _require_reaction_access(
    db: AsyncSession, family_id: UUID, chat_id: UUID, user: User, *extra: Perm
) -> None:
    member = await _require_member(family_id, user, db)
    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Чат не найден")
    await require_chat_perm(db, member, chat_id, Perm.VIEW_CHANNEL, *extra)
    _ensure_age_gate(chat, user)
    await _ensure_18plus_perm(chat, member, db)
    if user.is_bot and chat.encryption_protocol:
        raise HTTPException(status_code=403, detail="Боты недоступны в E2E-чатах")


@router.post(
    "/{chat_id}/messages/{message_id}/reactions",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def add_reaction(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    body: MessageReactionCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await _require_reaction_access(db, family_id, chat_id, user, Perm.ADD_REACTIONS)

    emoji = body.emoji.strip()
    if not EMOJI_RE.fullmatch(emoji):
        raise HTTPException(status_code=422, detail="Emoji must contain exactly one emoji")

    msg = await db.scalar(select(Message).where(Message.id == message_id))
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")

    result = await db.execute(
        pg_insert(MessageReaction)
        .values(
            message_id=message_id,
            user_id=user.id,
            emoji=emoji,
        )
        .on_conflict_do_nothing(
            index_elements=["message_id", "user_id", "emoji"],
        )
    )
    await db.commit()

    if (result.rowcount or 0) == 0:
        return

    await ws_manager.broadcast_to_chat(
        chat_id,
        {
            "type": "reaction_added",
            "message_id": str(message_id),
            "emoji": emoji,
            "user_id": str(user.id),
            "display_name": user.display_name,
        },
    )


@router.delete(
    "/{chat_id}/messages/{message_id}/reactions/{emoji}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_reaction(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    emoji: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await _require_reaction_access(db, family_id, chat_id, user)

    if not EMOJI_RE.fullmatch(emoji):
        raise HTTPException(status_code=422, detail="Emoji must contain exactly one emoji")

    msg = await db.scalar(select(Message).where(Message.id == message_id))
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")

    result = await db.execute(
        delete(MessageReaction).where(
            MessageReaction.message_id == message_id,
            MessageReaction.user_id == user.id,
            MessageReaction.emoji == emoji,
        )
    )
    await db.commit()

    if (result.rowcount or 0) > 0:
        await ws_manager.broadcast_to_chat(
            chat_id,
            {
                "type": "reaction_removed",
                "message_id": str(message_id),
                "emoji": emoji,
                "user_id": str(user.id),
            },
        )


@router.post(
    "/{chat_id}/messages/{message_id}/interactions",
    response_model=InteractionCreatedResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def create_interaction(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    body: InteractionRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Человек кликнул кнопку / выбрал в select на сообщении бота. Создаём
    pending-интеракцию и шлём событие боту-автору на gateway."""
    m = await _require_member(family_id, user, db)
    await require_chat_perm(db, m, chat_id, Perm.VIEW_CHANNEL)

    msg = await db.scalar(select(Message).where(Message.id == message_id))
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")
    if not has_component(msg.components, body.custom_id, body.type):
        raise HTTPException(status_code=404, detail="Component not found on message")
    if not msg.author_id:
        raise HTTPException(status_code=409, detail="Message has no bot author")
    author = await db.get(User, msg.author_id)
    if author is None or not author.is_bot:
        raise HTTPException(status_code=409, detail="Message is not from a bot")

    iid = interaction_store.create(
        message_id=msg.id,
        chat_id=chat_id,
        family_id=family_id,
        bot_id=author.id,
        user_id=user.id,
    )
    await ws_manager.broadcast_to_user(
        author.id,
        {
            "type": "interaction",
            "interaction_id": iid,
            "custom_id": body.custom_id,
            "component_type": body.type,
            "values": body.values or [],
            "message_id": str(msg.id),
            "chat_id": str(chat_id),
            "family_id": str(family_id),
            "user": {"id": str(user.id), "display_name": user.display_name},
        },
    )
    return InteractionCreatedResponse(interaction_id=iid)


@router.post(
    "/{chat_id}/messages/{message_id}/interactions/{interaction_id}/submit",
    response_model=InteractionCreatedResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def submit_modal(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    interaction_id: str,
    body: ModalSubmitRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Человек отправил форму (модалку), которую боту открыл через
    BotInteractionResponse(type="modal"). Создаём новую pending-интеракцию
    для ответа бота и пересылаем значения полей на gateway."""
    m = await _require_member(family_id, user, db)
    await require_chat_perm(db, m, chat_id, Perm.VIEW_CHANNEL)

    pending = interaction_store.consume(interaction_id)
    if pending is None or pending.kind != "modal":
        raise HTTPException(status_code=404, detail="Modal interaction not found or expired")
    if pending.user_id != user.id:
        raise HTTPException(status_code=403, detail="Not your interaction")
    if pending.chat_id != chat_id or pending.message_id != message_id:
        raise HTTPException(status_code=404, detail="Interaction does not match this message")

    new_iid = interaction_store.create(
        message_id=pending.message_id,
        chat_id=chat_id,
        family_id=family_id,
        bot_id=pending.bot_id,
        user_id=user.id,
    )
    await ws_manager.broadcast_to_user(
        pending.bot_id,
        {
            "type": "modal_submit",
            "interaction_id": new_iid,
            "modal_custom_id": pending.modal_custom_id,
            "values": body.values,
            "message_id": str(pending.message_id),
            "chat_id": str(chat_id),
            "family_id": str(family_id),
            "user": {"id": str(user.id), "display_name": user.display_name},
        },
    )
    return InteractionCreatedResponse(interaction_id=new_iid)


@router.websocket("/{chat_id}/ws")
async def chat_ws(
    websocket: WebSocket,
    family_id: UUID,
    chat_id: UUID,
):
    identity = await authenticate_websocket(websocket)
    if identity is None:
        return
    user_id, token_iat = identity

    async with AsyncSessionLocal() as db:
        user = await db.scalar(select(User).where(User.id == user_id))
        if not user:
            await websocket.close(code=4001)
            return

        if token_iat is not None and token_iat + timedelta(seconds=1) < user.password_changed_at:
            await websocket.close(code=4001)
            return

        # Глобальный бан: закрываем и ticket-путь (revocation по password_changed_at
        # не срабатывает при token_iat is None).
        if is_banned_now(user):
            await websocket.close(code=4003)
            return

        chat = await db.get(Chat, chat_id)
        if (
            not chat
            or chat.family_id != family_id
            or not await recipients_for_chat(db, chat, {user_id})
        ):
            await websocket.close(code=4003)
            return

        last_seen_at = user.last_seen_at

    await websocket.accept()
    await ws_manager.connect(chat_id, websocket, family_id=family_id, user_id=user_id)
    became_online = await ws_manager.register_presence_connection(family_id, user_id, websocket)
    if became_online:
        async with AsyncSessionLocal() as db:
            u = await db.get(User, user_id)
            if u:
                u.is_online = True
                await db.commit()
                last_seen_at = u.last_seen_at
        await ws_manager.broadcast_to_family(
            family_id,
            _presence_payload(
                family_id=family_id,
                user_id=user_id,
                is_online=True,
                last_seen_at=last_seen_at,
            ),
        )

    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        pass
    finally:
        ws_manager.disconnect(chat_id, websocket)
        became_offline = await ws_manager.unregister_presence_connection(
            family_id,
            user_id,
            websocket,
        )
        if became_offline:
            offline_seen = datetime.now(timezone.utc)
            async with AsyncSessionLocal() as db:
                u = await db.get(User, user_id)
                if u:
                    u.is_online = False
                    u.last_seen_at = offline_seen
                    await db.commit()
                    offline_seen = u.last_seen_at
            await ws_manager.broadcast_to_family(
                family_id,
                _presence_payload(
                    family_id=family_id,
                    user_id=user_id,
                    is_online=False,
                    last_seen_at=offline_seen,
                ),
            )


# ── Bot Dev API (аутентификация bot-токеном) ─────────────────────────────────
# Действия бота переиспользуют те же помощники и проверки, что и человеческие
# эндпоинты выше (членство, права, слоумод, модерация, broadcast в ws_manager).
bot_router = APIRouter(prefix="/bot", tags=["bot"])


@bot_router.get("/me")
async def bot_me(
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    rows = await db.execute(
        select(Membership.family_id).where(Membership.user_id == bot_user.id)
    )
    return {
        "id": str(bot_user.id),
        "username": bot_user.username,
        "display_name": bot_user.display_name,
        "is_bot": True,
        "family_ids": [str(fid) for (fid,) in rows.all()],
    }


@bot_router.post(
    "/families/{family_id}/chats/{chat_id}/messages",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def bot_send_message(
    family_id: UUID,
    chat_id: UUID,
    body: BotSendMessageRequest,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    membership = await _require_member(family_id, bot_user, db)

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")

    _ensure_age_gate(chat, bot_user)
    await _ensure_18plus_perm(chat, membership, db)
    await require_chat_perm(db, membership, chat_id, Perm.VIEW_CHANNEL, Perm.SEND_MESSAGES)
    await _enforce_slow_mode(chat, bot_user, membership, db)

    # У ботов нет устройств и ключей: бот-API работает с плейнтекстом на
    # сервере, и его допуск в E2E-чат стал бы серверным «оракулом» содержимого.
    if chat.encryption_protocol:
        raise HTTPException(status_code=403, detail="Боты недоступны в E2E-чатах")

    enforce_message_content(await get_settings(db, family_id), body.text)

    mentions = _parse_mentions(body.text)
    msg = Message(
        chat_id=chat_id,
        author_id=bot_user.id,
        text=body.text,
        reply_to_id=body.reply_to_id,
        mentions=mentions,
        components=dump_components(body.components),
    )
    db.add(msg)
    await db.flush()
    await db.refresh(msg, ["author"])
    await db.commit()

    msg_dict = _msg_to_dict(msg)
    await ws_manager.broadcast_to_chat(chat_id, {"type": "new_message", "message": msg_dict})

    if mentions:
        await ws_manager.broadcast_to_family_users(
            family_id,
            await recipients_for_chat(db, chat),
            {
                "type": "mention",
                "from": bot_user.display_name,
                "chat_id": str(chat_id),
                "chat_name": chat.name,
                "text": body.text[:100],
                "mentions": mentions,
            },
        )

    push_body = f"{bot_user.display_name}: {_push_preview(body.text)}"
    _schedule_message_push(chat=chat, family_id=family_id, author_id=bot_user.id, body=push_body)

    return _msg_response(msg, bot_user.display_name)


@bot_router.get(
    "/families/{family_id}/chats/{chat_id}/messages",
    response_model=list[MessageResponse],
)
async def bot_poll_messages(
    family_id: UUID,
    chat_id: UUID,
    limit: int = Query(default=50, ge=1, le=100),
    before_id: UUID | None = None,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    membership = await _require_member(family_id, bot_user, db)

    chat = await db.get(Chat, chat_id)
    if not chat or chat.family_id != family_id:
        raise HTTPException(status_code=404, detail="Chat not found")

    await require_chat_perm(db, membership, chat_id, Perm.VIEW_CHANNEL, Perm.READ_HISTORY)
    _ensure_age_gate(chat, bot_user)
    await _ensure_18plus_perm(chat, membership, db)

    # См. bot_send_message: ботам в E2E-чаты нельзя (даже читать шифротекст —
    # незачем, а метаданные истории им не положены).
    if chat.encryption_protocol:
        raise HTTPException(status_code=403, detail="Боты недоступны в E2E-чатах")

    messages = await _load_messages_page(db, chat_id, limit, before_id)
    return [_msg_response(m) for m in messages]


@bot_router.get("/families/{family_id}/chats", response_model=list[BotChatInfo])
async def bot_list_chats(
    family_id: UUID,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    """Чаты, видимые боту (VIEW_CHANNEL) — чтобы бот находил chat_id сам."""
    m = await _require_member(family_id, bot_user, db)
    chats = (
        await db.scalars(select(Chat).where(Chat.family_id == family_id))
    ).all()
    perms = await effective_permissions_for_chats(db, m, [c.id for c in chats])
    return [
        BotChatInfo(id=c.id, name=c.name, is_18plus=c.is_18plus)
        for c in chats
        # E2E-чаты для ботов не существуют (см. bot_send_message).
        if c.encryption_protocol is None
        and has_perm(perms.get(c.id, 0), Perm.VIEW_CHANNEL)
    ]


@bot_router.post(
    "/families/{family_id}/chats/{chat_id}/messages/{message_id}/reactions",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def bot_add_reaction(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    body: MessageReactionCreate,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    await _require_reaction_access(db, family_id, chat_id, bot_user, Perm.ADD_REACTIONS)

    emoji = body.emoji.strip()
    if not EMOJI_RE.fullmatch(emoji):
        raise HTTPException(status_code=422, detail="Emoji must contain exactly one emoji")

    msg = await db.scalar(select(Message).where(Message.id == message_id))
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")

    result = await db.execute(
        pg_insert(MessageReaction)
        .values(message_id=message_id, user_id=bot_user.id, emoji=emoji)
        .on_conflict_do_nothing(index_elements=["message_id", "user_id", "emoji"])
    )
    await db.commit()

    if (result.rowcount or 0) == 0:
        return

    await ws_manager.broadcast_to_chat(
        chat_id,
        {
            "type": "reaction_added",
            "message_id": str(message_id),
            "emoji": emoji,
            "user_id": str(bot_user.id),
            "display_name": bot_user.display_name,
        },
    )


@bot_router.delete(
    "/families/{family_id}/chats/{chat_id}/messages/{message_id}/reactions/{emoji}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def bot_remove_reaction(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    emoji: str,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    await _require_reaction_access(db, family_id, chat_id, bot_user)

    if not EMOJI_RE.fullmatch(emoji):
        raise HTTPException(status_code=422, detail="Emoji must contain exactly one emoji")

    msg = await db.scalar(select(Message).where(Message.id == message_id))
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")

    result = await db.execute(
        delete(MessageReaction).where(
            MessageReaction.message_id == message_id,
            MessageReaction.user_id == bot_user.id,
            MessageReaction.emoji == emoji,
        )
    )
    await db.commit()

    if (result.rowcount or 0) > 0:
        await ws_manager.broadcast_to_chat(
            chat_id,
            {
                "type": "reaction_removed",
                "message_id": str(message_id),
                "emoji": emoji,
                "user_id": str(bot_user.id),
            },
        )


@bot_router.patch(
    "/families/{family_id}/chats/{chat_id}/messages/{message_id}",
    response_model=MessageResponse,
)
async def bot_edit_message(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    body: BotEditMessageRequest,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    """Бот редактирует ТОЛЬКО свои сообщения (текст и/или компоненты)."""
    m = await _require_member(family_id, bot_user, db)

    msg = await db.scalar(
        select(Message).where(Message.id == message_id).options(
            selectinload(Message.author),
            selectinload(Message.reactions),
            selectinload(Message.reads).selectinload(MessageRead.user),
        )
    )
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.author_id != bot_user.id:
        raise HTTPException(status_code=403, detail="Bot can only edit its own messages")

    await require_chat_perm(db, m, chat_id, Perm.MANAGE_OWN_MESSAGES)
    enforce_message_content(await get_settings(db, family_id), body.text)

    msg.text = body.text
    msg.edited = True
    msg.mentions = _parse_mentions(body.text)
    if body.components is not None:
        msg.components = dump_components(body.components)
    await db.commit()

    await ws_manager.broadcast_to_chat(
        chat_id,
        {
            "type": "message_edited",
            "message": {
                "id": str(msg.id),
                "text": msg.text,
                "edited": True,
                "components": msg.components or [],
            },
        },
    )
    return _msg_response(msg)


@bot_router.delete(
    "/families/{family_id}/chats/{chat_id}/messages/{message_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def bot_delete_message(
    family_id: UUID,
    chat_id: UUID,
    message_id: UUID,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    """Бот удаляет ТОЛЬКО свои сообщения."""
    m = await _require_member(family_id, bot_user, db)

    chat = await _load_chat_with_pin(db, family_id, chat_id)
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    msg = await db.get(Message, message_id)
    if not msg or msg.chat_id != chat_id:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.author_id != bot_user.id:
        raise HTTPException(status_code=403, detail="Bot can only delete its own messages")

    await require_chat_perm(db, m, chat_id, Perm.MANAGE_OWN_MESSAGES)

    was_pinned = chat.pinned_message_id == message_id
    if was_pinned:
        chat.pinned_message_id = None

    for item in msg.attachments or []:
        if isinstance(item, dict):
            await storage.delete_by_url(item.get("url"))

    await db.delete(msg)
    await db.commit()

    await ws_manager.broadcast_to_chat(
        chat_id,
        {"type": "message_deleted", "message_id": str(message_id)},
    )
    if was_pinned:
        await ws_manager.broadcast_to_chat(chat_id, _chat_pin_update_payload(chat))


@bot_router.post("/interactions/{interaction_id}/respond")
async def bot_respond_interaction(
    interaction_id: str,
    body: BotInteractionResponse,
    db: AsyncSession = Depends(get_db),
    bot_user: User = Depends(get_current_bot),
):
    """Бот отвечает на интеракцию: update_message / message / ack / modal."""
    pending = interaction_store.consume(interaction_id)
    if pending is None:
        raise HTTPException(status_code=404, detail="Interaction not found or expired")
    if pending.bot_id != bot_user.id:
        raise HTTPException(status_code=403, detail="Not your interaction")

    chat_id = pending.chat_id
    family_id = pending.family_id

    if body.type == "ack":
        return None

    if body.type == "modal":
        # body.modal гарантирован валидатором схемы. Открываем форму ТОЛЬКО
        # кликнувшему — модалка не идёт в общий чат.
        assert body.modal is not None
        new_iid = interaction_store.create(
            message_id=pending.message_id,
            chat_id=chat_id,
            family_id=family_id,
            bot_id=bot_user.id,
            user_id=pending.user_id,
            kind="modal",
            modal_custom_id=body.modal.custom_id,
            ttl=MODAL_REPLY_TTL_SECONDS,
        )
        await ws_manager.broadcast_to_user(
            pending.user_id,
            {
                "type": "modal_open",
                "interaction_id": new_iid,
                "chat_id": str(chat_id),
                "message_id": str(pending.message_id),
                "modal": body.modal.model_dump(),
            },
        )
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    if body.type == "update_message":
        msg = await db.scalar(
            select(Message).where(Message.id == pending.message_id).options(
                selectinload(Message.author),
                selectinload(Message.reactions),
                selectinload(Message.reads).selectinload(MessageRead.user),
            )
        )
        if not msg or msg.author_id != bot_user.id:
            raise HTTPException(status_code=404, detail="Message not found")
        if body.text is not None:
            enforce_message_content(await get_settings(db, family_id), body.text)
            msg.text = body.text
            msg.edited = True
            msg.mentions = _parse_mentions(body.text)
        if body.components is not None:
            msg.components = dump_components(body.components)
        await db.commit()
        await ws_manager.broadcast_to_chat(
            chat_id,
            {
                "type": "message_edited",
                "message": {
                    "id": str(msg.id),
                    "text": msg.text,
                    "edited": msg.edited,
                    "components": msg.components or [],
                },
            },
        )
        return _msg_response(msg)

    # body.type == "message" — новое сообщение от бота
    if not body.text:
        raise HTTPException(status_code=422, detail="text is required for a 'message' response")
    enforce_message_content(await get_settings(db, family_id), body.text)

    if body.ephemeral:
        # Виден только кликнувшему: НЕ сохраняем как Message и НЕ шлём в общий
        # чат — иначе перестал бы быть приватным для остальных участников.
        await ws_manager.broadcast_to_user(
            pending.user_id,
            {
                "type": "ephemeral_message",
                "chat_id": str(chat_id),
                "text": body.text,
                "components": dump_components(body.components),
                "author_id": str(bot_user.id),
                "author_display_name": bot_user.display_name,
            },
        )
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    mentions = _parse_mentions(body.text)
    new_msg = Message(
        chat_id=chat_id,
        author_id=bot_user.id,
        text=body.text,
        mentions=mentions,
        components=dump_components(body.components),
    )
    db.add(new_msg)
    await db.flush()
    await db.refresh(new_msg, ["author"])
    await db.commit()
    await ws_manager.broadcast_to_chat(
        chat_id, {"type": "new_message", "message": _msg_to_dict(new_msg)}
    )
    return _msg_response(new_msg, bot_user.display_name)
