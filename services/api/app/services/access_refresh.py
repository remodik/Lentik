"""Фиксируем изменение прав и задание на сверку звонков одной транзакцией."""

import asyncio
import logging
from uuid import UUID, uuid4

from redis.exceptions import LockError
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import redis_client
from app.db.session import AsyncSessionLocal
from app.models.access_refresh import AccessRefresh
from app.services import calls

logger = logging.getLogger(__name__)


async def _deliver(db: AsyncSession, family_id: UUID, generation: UUID) -> None:
    try:
        await calls.refresh_access(family_id)
        # Узел, запущенный в локальном режиме из-за сбоя Redis, не должен
        # подтверждать задание за остальные узлы.
        if redis_client.is_enabled() and await redis_client.get_redis() is None:
            return
        # За время сверки могла появиться новая запись для той же семьи.
        await db.execute(
            delete(AccessRefresh).where(
                AccessRefresh.family_id == family_id,
                AccessRefresh.generation == generation,
            )
        )
        await db.commit()
    except LockError:
        logger.warning("Занята блокировка звонков семьи %s, повторим позже", family_id)
    except Exception:
        # Права уже сохранены. Оставляем задание до следующей попытки.
        logger.exception("Отложена проверка звонков семьи %s", family_id)
        await db.rollback()


async def commit_access_change(db: AsyncSession, *family_ids: UUID) -> None:
    """Единая точка сохранения прав, членства, блокировок и доступности чатов."""
    changes = {fid: uuid4() for fid in sorted(set(family_ids))}
    for fid, generation in changes.items():
        stmt = insert(AccessRefresh).values(family_id=fid, generation=generation)
        await db.execute(
            stmt.on_conflict_do_update(
                index_elements=[AccessRefresh.family_id],
                set_={"generation": generation},
            )
        )
    await db.commit()
    # Отдельная сессия сохраняет объекты ответа при откате неудачной попытки.
    async with AsyncSession(
        bind=db.bind, join_transaction_mode="create_savepoint"
    ) as delivery:
        for fid, generation in changes.items():
            await _deliver(delivery, fid, generation)


async def retry_pending() -> None:
    async with AsyncSessionLocal() as db:
        rows = (
            await db.execute(select(AccessRefresh.family_id, AccessRefresh.generation))
        ).all()
        await db.rollback()
        for fid, generation in rows:
            await _deliver(db, fid, generation)


async def run_access_refresh() -> None:
    """Работает и на веб-узлах с отключёнными планировщиками напоминаний."""
    while True:
        try:
            await retry_pending()
        except Exception:
            logger.exception("Не удалось прочитать очередь проверки прав")
        await asyncio.sleep(5)
