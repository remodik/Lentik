"""Явный тип системного события в истории сообщений."""

import sqlalchemy as sa

from alembic import op

revision = "044_message_system_event"
down_revision = "043_reconcile_expo_history"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Старые сообщения без автора могут принадлежать удалённым аккаунтам.
    op.add_column("messages", sa.Column("system_event", sa.String(32), nullable=True))


def downgrade() -> None:
    op.drop_column("messages", "system_event")
