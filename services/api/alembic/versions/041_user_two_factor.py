"""Хранение настроек TOTP и одноразовых кодов."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "041_user_two_factor"
down_revision = "040_user_achievements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "two_factor_enabled",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    op.add_column("users", sa.Column("two_factor_secret_encrypted", sa.Text()))
    op.add_column(
        "users",
        sa.Column(
            "two_factor_backup_codes_hash",
            JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )
    op.add_column("users", sa.Column("two_factor_last_timecode", sa.BigInteger()))


def downgrade() -> None:
    op.drop_column("users", "two_factor_last_timecode")
    op.drop_column("users", "two_factor_backup_codes_hash")
    op.drop_column("users", "two_factor_secret_encrypted")
    op.drop_column("users", "two_factor_enabled")
