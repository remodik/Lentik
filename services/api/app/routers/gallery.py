import uuid
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.deps import get_current_user
from app.core.rate_limit import gallery_upload_limiter
from app.core.file_signatures import enforce_safe_signature
from app.core.permissions import Perm, has_perm
from app.core.storage import storage
from app.db.deps import get_db
from app.models.gallery_item import GalleryItem, MediaType
from app.models.membership import Membership
from app.models.user import User
from app.schemas.gallery import BulkDeleteRequest, GalleryItemResponse
from app.services.achievements import evaluate_achievements
from app.services.roles import effective_permissions

router = APIRouter(prefix="/families/{family_id}/gallery", tags=["gallery"])

ALLOWED_IMAGES = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".bmp"}
ALLOWED_VIDEOS = {".mp4", ".mov", ".avi", ".webm", ".mkv", ".m4v", ".3gp"}
ALLOWED_FILES = {
    # Documents
    ".pdf", ".doc", ".docx", ".odt", ".rtf", ".txt", ".md",
    # Spreadsheets
    ".xls", ".xlsx", ".ods", ".csv",
    # Presentations
    ".ppt", ".pptx", ".odp",
    # Archives
    ".zip", ".rar", ".7z", ".tar", ".gz",
    # Audio
    ".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac",
    # E-books
    ".epub", ".fb2", ".mobi",
}
MAX_FILE_SIZE = 50 * 1024 * 1024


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


def _item_to_response(item: GalleryItem) -> GalleryItemResponse:
    return GalleryItemResponse(
        id=item.id,
        family_id=item.family_id,
        uploaded_by=item.uploaded_by,
        uploaded_by_name=item.uploader.display_name if item.uploader else None,
        media_type=item.media_type,
        url=item.url,
        file_name=item.file_name,
        file_size=item.file_size,
        caption=item.caption,
        created_at=item.created_at,
    )


@router.get("", response_model=list[GalleryItemResponse])
async def list_gallery(
    family_id: UUID,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await _require_member(family_id, user, db)
    items = await db.scalars(
        select(GalleryItem)
        .where(GalleryItem.family_id == family_id)
        .options(selectinload(GalleryItem.uploader))
        .order_by(GalleryItem.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    return [_item_to_response(i) for i in items.all()]


@router.post("", response_model=GalleryItemResponse, status_code=status.HTTP_201_CREATED)
async def upload_to_gallery(
    family_id: UUID,
    file: UploadFile = File(...),
    caption: str | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await _require_member(family_id, user, db)
    await gallery_upload_limiter.enforce(str(user.id))

    original_name = file.filename or "file"
    ext = Path(original_name).suffix.lower()

    if ext in ALLOWED_IMAGES:
        media_type = MediaType.IMAGE
    elif ext in ALLOWED_VIDEOS:
        media_type = MediaType.VIDEO
    elif ext in ALLOWED_FILES:
        media_type = MediaType.FILE
    else:
        raise HTTPException(status_code=415, detail="Неподдерживаемый формат файла")

    content = await file.read()
    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(status_code=413, detail="Файл слишком большой (макс. 50 МБ)")
    enforce_safe_signature(ext, content)

    filename = f"{uuid.uuid4()}{ext}"
    try:
        await storage.save(f"{family_id}/{filename}", content, file.content_type)
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail="Не удалось сохранить файл. Проверьте права на папку загрузок.",
        ) from exc

    url = f"/static/uploads/{family_id}/{filename}"

    item = GalleryItem(
        family_id=family_id,
        uploaded_by=user.id,
        media_type=media_type,
        url=url,
        file_name=original_name,
        file_size=len(content),
        caption=caption,
    )
    db.add(item)
    if item.media_type == MediaType.IMAGE:
        await evaluate_achievements(db, family_id, user.id, metric="photos")
    await db.commit()

    item = await db.scalar(
        select(GalleryItem)
        .where(GalleryItem.id == item.id)
        .options(selectinload(GalleryItem.uploader))
    )
    return _item_to_response(item)


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_gallery_item(
    family_id: UUID,
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    item = await db.get(GalleryItem, item_id)
    if not item or item.family_id != family_id:
        raise HTTPException(status_code=404, detail="Item not found")

    is_own = item.uploaded_by == user.id
    if not is_own and m.role.value != "owner":
        bits = await effective_permissions(db, m.id)
        if not has_perm(bits, Perm.MANAGE_GALLERY):
            raise HTTPException(status_code=403, detail="Недостаточно прав для удаления чужих файлов")

    await storage.delete_by_url(item.url)

    await db.delete(item)
    await db.commit()


@router.post("/bulk-delete", status_code=status.HTTP_204_NO_CONTENT)
async def bulk_delete_gallery(
    family_id: UUID,
    body: BulkDeleteRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)
    can_manage_others = m.role.value == "owner" or has_perm(
        await effective_permissions(db, m.id), Perm.MANAGE_GALLERY
    )
    items = await db.scalars(
        select(GalleryItem).where(
            GalleryItem.family_id == family_id,
            GalleryItem.id.in_(body.ids),
        )
    )
    for item in items.all():
        if item.uploaded_by != user.id and not can_manage_others:
            continue
        await storage.delete_by_url(item.url)
        await db.delete(item)
    await db.commit()
