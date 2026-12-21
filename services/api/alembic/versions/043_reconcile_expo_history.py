"""Довести обе опубликованные схемы 042_expo_push до одной версии."""

import sqlalchemy as sa
from alembic import context, op

revision = "043_reconcile_expo_history"
down_revision = "042_expo_push"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # В master ревизия 042 шла сразу за 038, в dev — после 039–041.
    # Alembic уже считает эти шаги выполненными на обеих базах.
    inspector = sa.inspect(op.get_bind())
    tables = set(inspector.get_table_names())
    tree = {c["name"] for c in inspector.get_columns("family_tree_persons")}
    users = {c["name"] for c in inspector.get_columns("users")}
    features = [
        "wishlist_items" in tables,
        "shopping_lists" in tables,
        "shopping_items" in tables,
        "user_achievements" in tables,
        "created_by" in tree,
        "two_factor_enabled" in users,
        "two_factor_secret_encrypted" in users,
        "two_factor_backup_codes_hash" in users,
        "two_factor_last_timecode" in users,
    ]
    if all(features):
        return
    if any(features):
        raise RuntimeError("Неполная схема 039–041. Проверьте структуру БД до обновления.")

    # Повторно используем исходный DDL в той же транзакции, не меняя подписки 042.
    for step in ("039_wishlists_and_shopping", "040_user_achievements", "041_user_two_factor"):
        context.script.get_revision(step).module.upgrade()


def downgrade() -> None:
    # Каноническая 042 уже включает 039–041. Удалять их данные здесь нельзя.
    pass
