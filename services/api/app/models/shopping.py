import uuid

from sqlalchemy import ForeignKey, ForeignKeyConstraint, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ShoppingList(Base):
    __tablename__ = "shopping_lists"
    __table_args__ = (
        UniqueConstraint("family_id", "id", name="uq_shopping_list_family_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    family_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("families.id", ondelete="CASCADE")
    )
    title: Mapped[str] = mapped_column(String(200))


class ShoppingItem(Base):
    __tablename__ = "shopping_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ("family_id", "list_id"),
            ("shopping_lists.family_id", "shopping_lists.id"),
            ondelete="CASCADE",
        ),
        Index("ix_shopping_item_family_list", "family_id", "list_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    family_id: Mapped[uuid.UUID]
    list_id: Mapped[uuid.UUID]
    title: Mapped[str] = mapped_column(String(200))
    added_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    purchased_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    version: Mapped[int] = mapped_column(server_default="1")
    is_purchased: Mapped[bool] = mapped_column(server_default="false")
