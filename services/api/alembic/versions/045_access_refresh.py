"""Повторная проверка звонков после изменения прав семьи."""

import sqlalchemy as sa

from alembic import op

revision = "045_access_refresh"
down_revision = "044_message_system_event"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "access_refresh",
        sa.Column("family_id", sa.Uuid(), primary_key=True),
        sa.Column("generation", sa.Uuid(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("access_refresh")
