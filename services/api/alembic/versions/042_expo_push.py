"""Подписки устройств и подтверждения доставки Expo Push."""

import sqlalchemy as sa
from alembic import op

revision = "042_expo_push"
down_revision = "041_user_two_factor"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("push_subscriptions", sa.Column("expo_push_token", sa.Text()))
    for column in ("endpoint", "p256dh", "auth"):
        op.alter_column("push_subscriptions", column, existing_type=sa.Text(), nullable=True)
    op.create_unique_constraint(
        "uq_push_subscriptions_expo_token", "push_subscriptions", ["expo_push_token"]
    )
    op.create_check_constraint(
        "ck_push_subscriptions_transport",
        "push_subscriptions",
        "(expo_push_token IS NULL AND endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL)"
        " OR (expo_push_token IS NOT NULL AND endpoint IS NULL AND p256dh IS NULL AND auth IS NULL)",
    )
    op.create_table(
        "expo_push_receipts",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column(
            "subscription_id",
            sa.Uuid(),
            sa.ForeignKey("push_subscriptions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("subscription_created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("check_after", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    for column in ("subscription_id", "check_after"):
        op.create_index(f"ix_expo_push_receipts_{column}", "expo_push_receipts", [column])


def downgrade() -> None:
    op.drop_table("expo_push_receipts")
    op.execute("DELETE FROM push_subscriptions WHERE expo_push_token IS NOT NULL")
    op.drop_constraint("ck_push_subscriptions_transport", "push_subscriptions", type_="check")
    op.drop_constraint("uq_push_subscriptions_expo_token", "push_subscriptions", type_="unique")
    op.drop_column("push_subscriptions", "expo_push_token")
    for column in ("endpoint", "p256dh", "auth"):
        op.alter_column("push_subscriptions", column, existing_type=sa.Text(), nullable=False)
