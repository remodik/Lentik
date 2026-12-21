from datetime import datetime
from uuid import UUID

from pydantic import BaseModel


class AchievementBadge(BaseModel):
    achievement_id: str
    unlocked_at: datetime


class RecentAchievementBadge(AchievementBadge):
    name: str
    icon: str


class AchievementProgress(BaseModel):
    id: str
    name: str
    description: str
    icon: str
    current: int
    target: int
    unlocked_at: datetime | None


class AchievementMember(BaseModel):
    user_id: UUID
    display_name: str
    avatar_url: str | None
    badges: list[AchievementBadge]


class FamilyAchievementsResponse(BaseModel):
    catalog: list[AchievementProgress]
    leaderboard: list[AchievementMember]
