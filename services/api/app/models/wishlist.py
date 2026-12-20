import uuid
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    ForeignKeyConstraint,
    Index,
    Numeric,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class WishlistItem(Base):
    __tablename__ = "wishlist_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ("family_id", "owner_id"),
            ("memberships.family_id", "memberships.user_id"),
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ("family_id", "reserved_by_user_id"),
            ("memberships.family_id", "memberships.user_id"),
            ondelete="SET NULL (reserved_by_user_id)",
        ),
        CheckConstraint(
            "owner_id <> reserved_by_user_id", name="ck_wishlist_no_self_reservation"
        ),
        Index("ix_wishlist_family_owner", "family_id", "owner_id"),
        Index("ix_wishlist_family_reserver", "family_id", "reserved_by_user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    family_id: Mapped[uuid.UUID]
    owner_id: Mapped[uuid.UUID]
    title: Mapped[str] = mapped_column(String(200))
    url: Mapped[str | None] = mapped_column(Text)
    price_estimate: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    comment: Mapped[str | None] = mapped_column(Text)
    priority: Mapped[str] = mapped_column(String(10), server_default="normal")
    is_received: Mapped[bool] = mapped_column(server_default="false")
    reserved_by_user_id: Mapped[uuid.UUID | None]
