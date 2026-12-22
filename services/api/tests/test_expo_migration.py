"""Проверка обновления двух исторических вариантов 042_expo_push на PostgreSQL."""

from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory

from app.core.config import settings


@pytest.fixture
def migration_db(_create_test_database, monkeypatch):
    # Отдельная схема в тестовой БД, без таблиц, созданных через create_all.
    url = sa.make_url(settings.database_url).set(database="lentik_test")
    monkeypatch.setattr(settings, "database_url", url.render_as_string(hide_password=False))
    schema = f"migration_{uuid4().hex}"
    monkeypatch.setenv("PGOPTIONS", f"-csearch_path={schema}")
    engine = sa.create_engine(url.set(drivername="postgresql+psycopg2"))
    with engine.begin() as conn:
        conn.execute(sa.schema.CreateSchema(schema))
    try:
        yield engine
    finally:
        with engine.begin() as conn:
            conn.execute(sa.schema.DropSchema(schema, cascade=True))
        engine.dispose()


@pytest.mark.parametrize("source", ["master", "dev", "partial"])
def test_reconcile_expo_history(migration_db, source):
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    if source == "dev":
        command.upgrade(cfg, "042_expo_push")
    else:
        # В master операции 042 выполнялись непосредственно после 038.
        command.upgrade(cfg, "038_e2ee_signal")
        with migration_db.begin() as conn:
            with Operations.context(MigrationContext.configure(conn)):
                ScriptDirectory.from_config(cfg).get_revision("042_expo_push").module.upgrade()
        command.stamp(cfg, "042_expo_push")

    with migration_db.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO users (id, username, display_name, password_hash, is_online) "
            "VALUES (gen_random_uuid(), 'fixture', 'fixture', 'fixture', false)"
        )
        conn.exec_driver_sql(
            "INSERT INTO push_subscriptions (id, user_id, expo_push_token) "
            "SELECT gen_random_uuid(), id, 'fixture' FROM users"
        )
        if source == "dev":
            conn.exec_driver_sql("UPDATE users SET two_factor_last_timecode = 123")
            conn.exec_driver_sql("INSERT INTO families (id, name) VALUES (gen_random_uuid(), 'fixture')")
            conn.exec_driver_sql(
                "INSERT INTO shopping_lists (id, family_id, title) "
                "SELECT gen_random_uuid(), id, 'fixture' FROM families"
            )
            conn.exec_driver_sql(
                "INSERT INTO shopping_items (id, family_id, list_id, title, is_purchased) "
                "SELECT gen_random_uuid(), family_id, id, 'fixture', true FROM shopping_lists"
            )
        if source == "partial":
            conn.exec_driver_sql("ALTER TABLE users ADD COLUMN two_factor_enabled boolean")

    if source == "partial":
        with pytest.raises(RuntimeError, match="Неполная схема"):
            command.upgrade(cfg, "heads")
        with migration_db.connect() as conn:
            assert MigrationContext.configure(conn).get_current_revision() == "042_expo_push"
        return

    command.upgrade(cfg, "heads")
    command.upgrade(cfg, "heads")
    with migration_db.connect() as conn:
        assert MigrationContext.configure(conn).get_current_heads() == tuple(
            ScriptDirectory.from_config(cfg).get_heads()
        )
        assert "system_event" in {c["name"] for c in sa.inspect(conn).get_columns("messages")}
        assert "version" in {c["name"] for c in sa.inspect(conn).get_columns("shopping_items")}
        assert {"access_refresh", "shopping_lists", "shopping_items", "wishlist_items", "user_achievements",
                "expo_push_receipts"} <= set(sa.inspect(conn).get_table_names())
        assert conn.scalar(sa.text("SELECT expo_push_token FROM push_subscriptions")) == "fixture"
        if source == "dev":
            assert conn.execute(sa.text(
                "SELECT title, is_purchased, version FROM shopping_items"
            )).one() == ("fixture", True, 1)
        code = conn.scalar(sa.text("SELECT two_factor_last_timecode FROM users"))
        assert code == (123 if source == "dev" else None)
