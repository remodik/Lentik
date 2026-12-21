from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

import jwt
from jwt.exceptions import InvalidTokenError

from app.core.config import settings

SECRET_KEY = settings.jwt_secret
ALGORITHM = "HS256"
COOKIE_NAME = "lentik_token"


def create_access_token(user_id: UUID, *, not_before: datetime | None = None) -> str:
    """Выпустить JWT.

    Если передан `not_before` (как правило, `user.password_changed_at`),
    `iat` сдвигается на одну секунду вперёд от него — гарантия, что
    свежевыпущенный токен не будет отклонён проверкой
    `iat >= password_changed_at` из-за разной точности часов/Postgres.
    """
    now = datetime.now(timezone.utc)
    iat = now
    if not_before is not None and iat <= not_before:
        iat = not_before + timedelta(seconds=1)
    exp = iat + timedelta(minutes=settings.jwt_expire_minutes)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "iat": int(iat.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def decode_access_token(token: str) -> tuple[UUID, datetime] | None:
    """Вернуть (user_id, iat) или None при невалидном токене."""
    try:
        payload = jwt.decode(
            token,
            SECRET_KEY,
            algorithms=[ALGORITHM],
            options={"require": ["sub", "iat", "exp"], "verify_iat": False},
        )
        iat = datetime.fromtimestamp(int(payload["iat"]), tz=timezone.utc)
        # Допускаем небольшой сдвиг часов после смены PIN, не продлевая exp.
        if iat > datetime.now(timezone.utc) + timedelta(seconds=6):
            return None
        return UUID(payload["sub"]), iat
    except (InvalidTokenError, ValueError, TypeError, OSError, OverflowError):
        return None
