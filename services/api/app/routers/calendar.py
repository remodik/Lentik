from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.deps import get_current_user
from app.core.permissions import Perm, has_perm
from app.db.deps import get_db
from app.models.calendar_event import CalendarEvent
from app.models.membership import Membership
from app.models.user import User
from app.services.achievements import evaluate_achievements
from app.services.roles import effective_permissions
from app.schemas.calendar import (
    CalendarEventCreate, CalendarEventResponse, CalendarEventUpdate,
)
from app.ws.manager import ws_manager

router = APIRouter(prefix="/families/{family_id}/calendar", tags=["calendar"])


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


def _validate_event_range(starts_at: datetime, ends_at: datetime | None) -> None:
    if ends_at is not None and ends_at <= starts_at:
        raise HTTPException(status_code=422, detail="Конец события должен быть позже начала")


def _to_response(event: CalendarEvent) -> CalendarEventResponse:
    return CalendarEventResponse(
        id=event.id,
        family_id=event.family_id,
        created_by=event.created_by,
        creator_name=event.creator.display_name if event.creator else None,
        title=event.title,
        description=event.description,
        starts_at=event.starts_at,
        ends_at=event.ends_at,
        color=event.color,
        reminder_minutes=event.reminder_minutes,
        created_at=event.created_at,
    )


@router.get("", response_model=list[CalendarEventResponse])
async def list_events(
    family_id: UUID,
    # Границы валидируем на входе: без них monthrange/datetime кидают ValueError
    # на month=13/0 или year вне диапазона — и запрос падал в неотловленный 500.
    year: int | None = Query(default=None, ge=1, le=9999),
    month: int | None = Query(default=None, ge=1, le=12),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await _require_member(family_id, user, db)

    query = (
        select(CalendarEvent)
        .where(CalendarEvent.family_id == family_id)
        .options(selectinload(CalendarEvent.creator))
        .order_by(CalendarEvent.starts_at)
    )

    if year and month:
        from calendar import monthrange
        _, last_day = monthrange(year, month)
        month_start = datetime(year, month, 1, tzinfo=timezone.utc)
        # Включаем последний день целиком (до последней микросекунды), иначе
        # события после 23:59:59 последнего дня выпадали из выборки месяца.
        month_end = datetime(year, month, last_day, 23, 59, 59, 999999, tzinfo=timezone.utc)
        query = query.where(
            CalendarEvent.starts_at >= month_start,
            CalendarEvent.starts_at <= month_end,
        )

    result = await db.scalars(query)
    return [_to_response(e) for e in result.all()]


@router.post("", response_model=CalendarEventResponse, status_code=status.HTTP_201_CREATED)
async def create_event(
    family_id: UUID,
    body: CalendarEventCreate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    await _require_member(family_id, user, db)
    _validate_event_range(body.starts_at, body.ends_at)

    event = CalendarEvent(
        family_id=family_id,
        created_by=user.id,
        title=body.title,
        description=body.description,
        starts_at=body.starts_at,
        ends_at=body.ends_at,
        color=body.color,
        reminder_minutes=body.reminder_minutes,
        reminder_sent_at=None,
    )
    db.add(event)
    await db.flush()
    await db.refresh(event, ["creator"])
    await evaluate_achievements(db, family_id, user.id, metric="events")
    await db.commit()

    resp = _to_response(event)

    await ws_manager.broadcast_to_family(
        family_id,
        {
            "type": "calendar_event_created",
            "event_id": str(event.id),
            "title": event.title,
            "starts_at": event.starts_at.isoformat(),
            "creator_name": user.display_name,
        },
    )

    return resp


@router.patch("/{event_id}", response_model=CalendarEventResponse)
async def update_event(
    family_id: UUID,
    event_id: UUID,
    body: CalendarEventUpdate,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)

    event = await db.scalar(
        select(CalendarEvent)
        .where(CalendarEvent.id == event_id, CalendarEvent.family_id == family_id)
        .options(selectinload(CalendarEvent.creator))
        # Одновременные переносы начала и окончания должны видеть правки друг друга.
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.created_by != user.id and m.role.value != "owner":
        bits = await effective_permissions(db, m.id)
        if not has_perm(bits, Perm.MANAGE_CALENDAR):
            raise HTTPException(status_code=403, detail="Недостаточно прав для изменения чужих событий")

    updated_fields = body.model_fields_set
    if body.starts_at is not None or "ends_at" in updated_fields:
        _validate_event_range(
            body.starts_at or event.starts_at,
            body.ends_at if "ends_at" in updated_fields else event.ends_at,
        )
    reset_reminder = False

    if "title" in updated_fields and body.title is not None:
        event.title = body.title
    if "description" in updated_fields:
        event.description = body.description
    if "starts_at" in updated_fields and body.starts_at is not None:
        if event.starts_at != body.starts_at:
            reset_reminder = True
        event.starts_at = body.starts_at
    if "ends_at" in updated_fields:
        event.ends_at = body.ends_at
    if "color" in updated_fields and body.color is not None:
        event.color = body.color
    if "reminder_minutes" in updated_fields:
        if event.reminder_minutes != body.reminder_minutes:
            reset_reminder = True
        event.reminder_minutes = body.reminder_minutes

    if reset_reminder:
        event.reminder_sent_at = None

    await db.commit()
    await db.refresh(event, ["creator"])
    return _to_response(event)


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_event(
    family_id: UUID,
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    m = await _require_member(family_id, user, db)

    event = await db.scalar(
        select(CalendarEvent).where(
            CalendarEvent.id == event_id,
            CalendarEvent.family_id == family_id,
        )
    )
    if not event:
        raise HTTPException(status_code=404, detail="Event not found")
    if event.created_by != user.id and m.role.value != "owner":
        bits = await effective_permissions(db, m.id)
        if not has_perm(bits, Perm.MANAGE_CALENDAR):
            raise HTTPException(status_code=403, detail="Недостаточно прав для удаления чужих событий")

    await db.delete(event)
    await db.commit()
