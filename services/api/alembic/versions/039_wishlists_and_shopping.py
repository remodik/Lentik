"""Семейные вишлисты и списки покупок."""

import sqlalchemy as sa
from alembic import op

revision = "039_wishlists_and_shopping"
down_revision = "038_e2ee_signal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "wishlist_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("family_id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("url", sa.Text()),
        sa.Column("price_estimate", sa.Numeric(12, 2)),
        sa.Column("comment", sa.Text()),
        sa.Column("priority", sa.String(10), nullable=False, server_default="normal"),
        sa.Column(
            "is_received", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.Column("reserved_by_user_id", sa.Uuid()),
        sa.ForeignKeyConstraint(
            ("family_id", "owner_id"),
            ("memberships.family_id", "memberships.user_id"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ("family_id", "reserved_by_user_id"),
            ("memberships.family_id", "memberships.user_id"),
            ondelete="SET NULL (reserved_by_user_id)",
        ),
        sa.CheckConstraint(
            "owner_id <> reserved_by_user_id", name="ck_wishlist_no_self_reservation"
        ),
    )
    op.create_index(
        "ix_wishlist_family_owner", "wishlist_items", ["family_id", "owner_id"]
    )
    op.create_index(
        "ix_wishlist_family_reserver",
        "wishlist_items",
        ["family_id", "reserved_by_user_id"],
    )

    op.create_table(
        "shopping_lists",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "family_id",
            sa.Uuid(),
            sa.ForeignKey("families.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.UniqueConstraint("family_id", "id", name="uq_shopping_list_family_id"),
    )
    op.create_table(
        "shopping_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("family_id", sa.Uuid(), nullable=False),
        sa.Column("list_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column(
            "added_by_user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
        ),
        sa.Column(
            "purchased_by_user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
        ),
        sa.Column(
            "is_purchased", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.ForeignKeyConstraint(
            ("family_id", "list_id"),
            ("shopping_lists.family_id", "shopping_lists.id"),
            ondelete="CASCADE",
        ),
    )
    op.create_index(
        "ix_shopping_item_family_list", "shopping_items", ["family_id", "list_id"]
    )


def downgrade() -> None:
    op.drop_table("shopping_items")
    op.drop_table("shopping_lists")
    op.drop_table("wishlist_items")
