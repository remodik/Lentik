from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_current_user
from app.db.deps import get_db
from app.models.membership import Membership
from app.models.user import User
from app.models.user_achievement import UserAchievement
from app.schemas.achievements import (
    AchievementBadge,
    AchievementMember,
    AchievementProgress,
    FamilyAchievementsResponse,
    RecentAchievementBadge,
)
from app.services.achievements import ACHIEVEMENTS, evaluate_family_achievements
from app.services.family import require_membership

router = APIRouter(prefix="/families/{family_id}/achievements", tags=["achievements"])

_catalog = {item.id: item for item in ACHIEVEMENTS}


@router.get("", response_model=FamilyAchievementsResponse)
async def get_achievements(
    family_id: UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> FamilyAchievementsResponse:
    await require_membership(family_id, user, db)
    response.headers["Cache-Control"] = "private, no-store"
    members = (
        await db.execute(
            select(User.id, User.display_name, User.avatar_url)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.family_id == family_id, User.is_bot.is_(False))
        )
    ).all()
    user_ids = [member.id for member in members]
    progress = await evaluate_family_achievements(db, family_id, user_ids)
    awards = await db.scalars(
        select(UserAchievement)
        .where(
            UserAchievement.family_id == family_id,
            UserAchievement.user_id.in_(user_ids),
            UserAchievement.achievement_id.in_(_catalog),
        )
        .order_by(UserAchievement.unlocked_at.desc(), UserAchievement.achievement_id)
    )
    badges: dict[UUID, list[AchievementBadge]] = {
        member_id: [] for member_id in user_ids
    }
    for award in awards:
        badges[award.user_id].append(
            AchievementBadge(
                achievement_id=award.achievement_id, unlocked_at=award.unlocked_at
            )
        )

    own_awards = {
        badge.achievement_id: badge.unlocked_at for badge in badges.get(user.id, [])
    }
    own_progress = progress.get(user.id, {})
    result = FamilyAchievementsResponse(
        catalog=[
            AchievementProgress(
                id=item.id,
                name=item.name,
                description=item.description,
                icon=item.icon,
                current=item.target
                if item.id in own_awards
                else min(own_progress.get(item.metric, 0), item.target),
                target=item.target,
                unlocked_at=own_awards.get(item.id),
            )
            for item in ACHIEVEMENTS
        ],
        leaderboard=[
            AchievementMember(
                user_id=member.id,
                display_name=member.display_name,
                avatar_url=member.avatar_url,
                badges=badges[member.id],
            )
            for member in sorted(
                members,
                key=lambda member: (
                    -len(badges[member.id]),
                    member.display_name.casefold(),
                    member.id,
                ),
            )
        ],
    )
    await db.commit()
    return result


@router.get("/members/{user_id}/recent", response_model=list[RecentAchievementBadge])
async def get_recent_achievements(
    family_id: UUID,
    user_id: UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> list[RecentAchievementBadge]:
    await require_membership(family_id, user, db)
    response.headers["Cache-Control"] = "private, no-store"
    awards = await db.scalars(
        select(UserAchievement)
        .join(
            Membership,
            (Membership.family_id == UserAchievement.family_id)
            & (Membership.user_id == UserAchievement.user_id),
        )
        .join(User, User.id == UserAchievement.user_id)
        .where(
            UserAchievement.family_id == family_id,
            UserAchievement.user_id == user_id,
            UserAchievement.achievement_id.in_(_catalog),
            User.is_bot.is_(False),
        )
        .order_by(UserAchievement.unlocked_at.desc(), UserAchievement.achievement_id)
        .limit(3)
    )
    return [
        RecentAchievementBadge(
            achievement_id=award.achievement_id,
            unlocked_at=award.unlocked_at,
            name=_catalog[award.achievement_id].name,
            icon=_catalog[award.achievement_id].icon,
        )
        for award in awards
    ]
