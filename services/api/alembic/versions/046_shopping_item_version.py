"""Порядок изменений пунктов списка покупок."""

import sqlalchemy as sa

from alembic import op

revision = "046_shopping_item_version"
down_revision = "045_access_refresh"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "shopping_items",
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    op.drop_column("shopping_items", "version")
