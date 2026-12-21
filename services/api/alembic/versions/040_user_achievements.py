"""Достижения участников и авторство узлов семейного древа."""

import sqlalchemy as sa
from alembic import op

revision = "040_user_achievements"
down_revision = "039_wishlists_and_shopping"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "family_tree_persons", sa.Column("created_by", sa.Uuid(), nullable=True)
    )
    op.create_foreign_key(
        "fk_tree_person_created_by",
        "family_tree_persons",
        "users",
        ["created_by"],
        ["id"],
        ondelete="SET NULL",
    )

    # Составной первичный ключ создаёт уникальный индекс для каждой награды.
    op.create_table(
        "user_achievements",
        sa.Column(
            "family_id",
            sa.Uuid(),
            sa.ForeignKey("families.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("achievement_id", sa.String(64), primary_key=True),
        sa.Column(
            "unlocked_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_table("user_achievements")
    op.drop_constraint(
        "fk_tree_person_created_by", "family_tree_persons", type_="foreignkey"
    )
    op.drop_column("family_tree_persons", "created_by")
