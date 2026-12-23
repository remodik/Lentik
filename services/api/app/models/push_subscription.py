import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

PUSH_TRANSPORT_CHECK = (
    "(expo_push_token IS NULL AND endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL)"
    " OR (expo_push_token IS NOT NULL AND endpoint IS NULL AND p256dh IS NULL AND auth IS NULL)"
)


class PushSubscription(Base):
    """Подписка браузера Web Push или устройства Expo."""

    __tablename__ = "push_subscriptions"
    __table_args__ = (
        UniqueConstraint("endpoint", name="uq_push_subscriptions_endpoint"),
        UniqueConstraint("expo_push_token", name="uq_push_subscriptions_expo_token"),
        CheckConstraint(PUSH_TRANSPORT_CHECK, name="ck_push_subscriptions_transport"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    endpoint: Mapped[str | None] = mapped_column(Text)
    p256dh: Mapped[str | None] = mapped_column(Text)
    auth: Mapped[str | None] = mapped_column(Text)
    expo_push_token: Mapped[str | None] = mapped_column(Text)
    android_calls: Mapped[bool] = mapped_column(Boolean, server_default=false())
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    def __repr__(self) -> str:
        return f"<PushSubscription user={self.user_id}>"


class ExpoPushReceipt(Base):
    """Ожидающий проверки результат доставки Expo."""

    __tablename__ = "expo_push_receipts"

    id: Mapped[str] = mapped_column(Text, primary_key=True)
    subscription_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("push_subscriptions.id", ondelete="CASCADE"), index=True
    )
    subscription_created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    check_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
