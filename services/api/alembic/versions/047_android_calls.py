"""Поддержка входящих звонков конкретной Android-установкой."""

import sqlalchemy as sa

from alembic import op

revision = "047_android_calls"
down_revision = "046_shopping_item_version"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "push_subscriptions",
        sa.Column(
            "android_calls", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )


def downgrade() -> None:
    op.drop_column("push_subscriptions", "android_calls")
