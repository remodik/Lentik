from dataclasses import dataclass
from uuid import UUID

from app.models.budget_transaction import BudgetTransaction
from app.models.calendar_event import CalendarEvent
from app.models.channel import Channel
from app.models.chat import Chat
from app.models.family_tree import FamilyTreePerson
from app.models.gallery_item import GalleryItem, MediaType
from app.models.membership import Membership
from app.models.message import Message
from app.models.note import Note
from app.models.post import Post
from app.models.reminder import Reminder
from app.models.time_capsule import TimeCapsule
from app.models.user import User
from app.models.user_achievement import UserAchievement
from sqlalchemy import func, literal, select, union_all
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession


@dataclass(frozen=True)
class Achievement:
    id: str
    name: str
    description: str
    icon: str
    metric: str
    target: int


ACHIEVEMENTS = (
    Achievement(
        "first_word",
        "Первое слово",
        "Отправьте первое сообщение в семейном чате.",
        "💬",
        "messages",
        1,
    ),
    Achievement(
        "life_of_the_party",
        "Душа компании",
        "Отправьте 100 сообщений в семейных чатах.",
        "🎉",
        "messages",
        100,
    ),
    Achievement(
        "first_photo",
        "Первый кадр",
        "Добавьте первое фото в семейную галерею.",
        "🖼️",
        "photos",
        1,
    ),
    Achievement(
        "photographer",
        "Фотограф",
        "Добавьте 10 фото в семейную галерею.",
        "📸",
        "photos",
        10,
    ),
    Achievement(
        "time_keeper",
        "Хранитель времени",
        "Создайте капсулу времени.",
        "⏳",
        "capsules",
        1,
    ),
    Achievement(
        "financier",
        "Финансист",
        "Добавьте 10 записей в семейный бюджет.",
        "💰",
        "budget",
        10,
    ),
    Achievement(
        "planner",
        "Планировщик",
        "Создайте 5 событий в семейном календаре.",
        "🗓️",
        "events",
        5,
    ),
    Achievement(
        "chronicler", "Летописец", "Добавьте 3 узла в семейное древо.", "🌳", "tree", 3
    ),
    Achievement(
        "birthday", "Именинник", "Укажите дату рождения в профиле.", "🎂", "birthday", 1
    ),
    Achievement(
        "note_taker", "На память", "Создайте общую заметку в семье.", "📝", "notes", 1
    ),
    Achievement(
        "reminder",
        "Всё под контролем",
        "Создайте общее напоминание в семье.",
        "🔔",
        "reminders",
        1,
    ),
    Achievement(
        "announcer",
        "Семейный вестник",
        "Опубликуйте первую запись в семейном канале.",
        "📣",
        "posts",
        1,
    ),
)


async def _progress(
    db: AsyncSession, family_id: UUID, user_ids: list[UUID], metrics: set[str]
) -> dict[UUID, dict[str, int]]:
    sources = {
        "messages": (
            Message.author_id,
            Chat.family_id == family_id,
            Message.chat_id == Chat.id,
        ),
        "photos": (
            GalleryItem.uploaded_by,
            GalleryItem.family_id == family_id,
            GalleryItem.media_type == MediaType.IMAGE,
        ),
        "capsules": (TimeCapsule.created_by, TimeCapsule.family_id == family_id),
        "budget": (
            BudgetTransaction.author_id,
            BudgetTransaction.family_id == family_id,
        ),
        "events": (CalendarEvent.created_by, CalendarEvent.family_id == family_id),
        "tree": (FamilyTreePerson.created_by, FamilyTreePerson.family_id == family_id),
        "birthday": (User.id, User.birthday.is_not(None)),
        "notes": (
            Note.author_id,
            Note.family_id == family_id,
            Note.is_personal.is_(False),
        ),
        "reminders": (
            Reminder.author_id,
            Reminder.family_id == family_id,
            Reminder.is_personal.is_(False),
        ),
        "posts": (
            Post.author_id,
            Channel.family_id == family_id,
            Post.channel_id == Channel.id,
        ),
    }
    counts = []
    for metric in sorted(metrics):
        actor, *conditions = sources[metric]
        counts.append(
            select(actor, literal(metric), func.count())
            .where(actor.in_(user_ids), *conditions)
            .group_by(actor)
        )

    progress: dict[UUID, dict[str, int]] = {user_id: {} for user_id in user_ids}
    for user_id, metric, count in await db.execute(union_all(*counts)):
        progress[user_id][metric] = count
    return progress


async def _unlock(
    db: AsyncSession,
    family_id: UUID,
    progress: dict[UUID, dict[str, int]],
    achievements: tuple[Achievement, ...],
    existing: set[tuple[UUID, str]],
) -> None:
    # Единый порядок вставки при одновременных пересчётах.
    earned = sorted(
        (user_id, item.id)
        for user_id, counts in progress.items()
        for item in achievements
        if counts.get(item.metric, 0) >= item.target
        and (user_id, item.id) not in existing
    )
    if earned:
        await db.execute(
            insert(UserAchievement)
            .values(
                [
                    {
                        "family_id": family_id,
                        "user_id": user_id,
                        "achievement_id": achievement_id,
                    }
                    for user_id, achievement_id in earned
                ]
            )
            .on_conflict_do_nothing(
                index_elements=["family_id", "user_id", "achievement_id"]
            )
        )


async def _earned_keys(
    db: AsyncSession,
    family_id: UUID,
    user_ids: list[UUID],
    achievements: tuple[Achievement, ...],
) -> set[tuple[UUID, str]]:
    return {
        (user_id, achievement_id)
        for user_id, achievement_id in await db.execute(
            select(UserAchievement.user_id, UserAchievement.achievement_id).where(
                UserAchievement.family_id == family_id,
                UserAchievement.user_id.in_(user_ids),
                UserAchievement.achievement_id.in_([item.id for item in achievements]),
            )
        )
    }


async def evaluate_achievements(
    db: AsyncSession, family_id: UUID, user_id: UUID, *, metric: str | None = None
) -> dict[str, int]:
    """Проверяет достижения в транзакции действия. Для события считает только его метрику."""
    achievements = tuple(
        item for item in ACHIEVEMENTS if metric is None or item.metric == metric
    )
    existing = await _earned_keys(db, family_id, [user_id], achievements)
    pending = tuple(item for item in achievements if (user_id, item.id) not in existing)
    if metric is not None and not pending:
        return {}

    if metric is not None:
        # Два одновременных действия участника должны увидеть вклад друг друга
        # при проверке порога. Блокировка действует до коммита самого действия.
        member_id = await db.scalar(
            select(Membership.id)
            .where(Membership.family_id == family_id, Membership.user_id == user_id)
            .with_for_update(key_share=True)
        )
        if member_id is None:
            return {}

    await db.flush()
    progress = await _progress(
        db, family_id, [user_id], {item.metric for item in achievements}
    )
    await _unlock(db, family_id, progress, pending, existing)
    return progress[user_id]


async def evaluate_family_achievements(
    db: AsyncSession, family_id: UUID, user_ids: list[UUID]
) -> dict[UUID, dict[str, int]]:
    """Засчитывает уже сохранённые действия участников при открытии раздела."""
    progress = await _progress(
        db, family_id, user_ids, {item.metric for item in ACHIEVEMENTS}
    )
    existing = await _earned_keys(db, family_id, user_ids, ACHIEVEMENTS)
    await _unlock(db, family_id, progress, ACHIEVEMENTS, existing)
    return progress
