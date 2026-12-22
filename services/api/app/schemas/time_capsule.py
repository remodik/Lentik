"""Схемы капсул времени."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class CapsuleCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    unlock_at: datetime


class CapsuleSealedEntryOut(BaseModel):
    id: uuid.UUID
    created_at: datetime


class CapsuleEntryOut(CapsuleSealedEntryOut):
    author_id: uuid.UUID | None
    author_display_name: str | None = None
    text: str
    attachments: list[dict] = []


class CapsuleRow(BaseModel):
    """Карточка капсулы в списке (без чужого контента)."""

    id: uuid.UUID
    title: str
    unlock_at: datetime
    opened: bool          # запечатана/открыта (now >= unlock_at)
    created_by: uuid.UUID | None
    created_at: datetime
    total_entries: int        # всего записей (число — не контент)
    contributors: int         # сколько участников добавили
    your_entries: int         # сколько добавил текущий пользователь


class CapsuleDetail(CapsuleRow):
    """До открытия доступны только метаданные собственных записей."""

    entries: list[CapsuleEntryOut] = []
    your_sealed_entries: list[CapsuleSealedEntryOut] = []


class CapsuleEntryCreateResult(BaseModel):
    id: uuid.UUID
