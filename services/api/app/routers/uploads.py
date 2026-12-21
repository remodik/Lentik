from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_current_user
from app.core.storage import storage
from app.core.uploads import safe_serve_params_for_name
from app.db.deps import get_db
from app.models.chat import Chat
from app.models.time_capsule import TimeCapsule, TimeCapsuleEntry
from app.models.user import User
from app.services.family import require_membership

router = APIRouter(prefix="/static/uploads", tags=["uploads"])

_SAFE_HEADERS = {
    "Cache-Control": "private, max-age=300",
    # Не давать браузеру угадывать тип (svg/html как text/html) — CWE-79.
    "X-Content-Type-Options": "nosniff",
}


def _validate_path_segment(value: str, field_name: str) -> str:
    """Разрешаем только одиночный сегмент пути (без traversal/разделителей)."""
    if (
        not value
        or value in {".", ".."}
        or "/" in value
        or "\\" in value
        or any(ord(ch) < 32 for ch in value)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {field_name}",
        )
    return value


async def _serve(
    stored_url: str, *, no_store: bool = False, audio_webm: bool = False
):
    headers = dict(_SAFE_HEADERS)
    if no_store:
        headers["Cache-Control"] = "private, no-store"
    path = storage.local_path_for_url(stored_url)
    media_type, disposition = safe_serve_params_for_name(path.name if path is not None else stored_url)
    if audio_webm and media_type == "video/webm":
        media_type = "audio/webm"
    headers["Content-Disposition"] = disposition

    # Локальный бэкенд — быстрый путь через FileResponse (как раньше).
    if path is not None:
        if not path.is_file():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
        return FileResponse(path, media_type=media_type, headers=headers)

    # Удалённый бэкенд (S3) — стримим с теми же защитными заголовками.
    result = await storage.open_stream_for_url(stored_url)
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    iterator, size = result
    if size:
        headers["Content-Length"] = str(size)
    return StreamingResponse(iterator, media_type=media_type, headers=headers)


@router.get("/avatars/{filename}")
async def download_avatar(
    filename: str,
    _user: User = Depends(get_current_user),
):
    safe_filename = _validate_path_segment(filename, "filename")
    return await _serve(f"/static/uploads/avatars/{safe_filename}")


@router.get("/chat_files/{chat_id}/{filename}")
async def download_chat_file(
    chat_id: UUID,
    filename: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    chat = await db.get(Chat, chat_id)
    if not chat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    await require_membership(chat.family_id, user, db)
    safe_filename = _validate_path_segment(filename, "filename")
    return await _serve(f"/static/uploads/chat_files/{chat_id}/{safe_filename}")


@router.get("/capsules/{family_id}/{capsule_id}/{filename}")
async def download_capsule_file(
    family_id: UUID,
    capsule_id: UUID,
    filename: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await require_membership(family_id, user, db)
    capsule = await db.get(TimeCapsule, capsule_id)
    if not capsule or capsule.family_id != family_id:
        raise HTTPException(status_code=404, detail="Капсула не найдена")
    if datetime.now(timezone.utc) < capsule.unlock_at:
        raise HTTPException(status_code=403, detail="Капсула ещё не открыта")

    safe_filename = _validate_path_segment(filename, "filename")
    stored_url = f"/static/uploads/capsules/{family_id}/{capsule_id}/{safe_filename}"
    attachments = await db.scalar(
        select(TimeCapsuleEntry.attachments).where(
            TimeCapsuleEntry.capsule_id == capsule_id,
            TimeCapsuleEntry.attachments.contains([{"url": stored_url}]),
        )
    )
    if not attachments:
        raise HTTPException(status_code=404, detail="Вложение не найдено")
    audio_webm = any(
        item["url"] == stored_url and item.get("content_type") == "audio/webm"
        for item in attachments
    )
    return await _serve(stored_url, no_store=True, audio_webm=audio_webm)


@router.get("/{family_id}/{filename}")
async def download_family_file(
    family_id: UUID,
    filename: str,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await require_membership(family_id, user, db)
    safe_filename = _validate_path_segment(filename, "filename")
    stored_url = f"/static/uploads/{family_id}/{safe_filename}"
    # Старые капсулы хранят файлы по общему адресу семьи.
    unlock_at = await db.scalar(
        select(func.max(TimeCapsule.unlock_at))
        .select_from(TimeCapsuleEntry)
        .join(TimeCapsule, TimeCapsule.id == TimeCapsuleEntry.capsule_id)
        .where(
            TimeCapsule.family_id == family_id,
            TimeCapsuleEntry.attachments.contains([{"url": stored_url}]),
        )
    )
    if unlock_at is not None and datetime.now(timezone.utc) < unlock_at:
        raise HTTPException(status_code=403, detail="Капсула ещё не открыта")
    return await _serve(stored_url, no_store=unlock_at is not None)
