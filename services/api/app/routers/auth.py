import random
import string
from datetime import datetime, timezone
from typing import NoReturn
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_current_user
from app.core import two_factor
from app.core.cookies import clear_auth_cookie, set_auth_cookie
from app.core.jwt import create_access_token
from app.core.rate_limit import (
    check_username_limiter,
    invite_ip_limiter,
    pin_failure_ip_limiter,
    pin_failure_limiter,
    register_ip_limiter,
)
from app.core.security import dummy_verify, hash_pin, is_legacy_pin_hash, verify_pin
from app.core.ws_tickets import ws_ticket_store
from app.db.deps import get_db
from app.models.membership import Membership, Role
from app.models.user import User
from app.schemas.auth import JoinByInviteRequest, JoinByInviteResponse, RegisterRequest
from app.schemas.auth_pin import (
    AuthPinRequest,
    AuthResponse,
    TwoFactorChallenge,
    TwoFactorConfirmRequest,
    TwoFactorDisableRequest,
    TwoFactorVerifyRequest,
)
from app.services import login_throttle
from app.services.bans import enforce_not_banned
from app.services.invites import consume_invite, lock_active_invite

router = APIRouter(prefix="/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


async def _generate_suggestions(base: str, db: AsyncSession, count: int = 3) -> list[str]:
    if count <= 0:
        return []
    # Как при входе и регистрации, сравниваем логины с учётом регистра.
    # Сохраняем лимит в 64 символа вместе с подчёркиванием и суффиксом.
    candidates = dict.fromkeys(
        f"{base[:60]}_{''.join(random.choices(string.digits + string.ascii_lowercase, k=3))}"
        for _ in range(max(20, count * 4))
    )
    taken = set(await db.scalars(select(User.username).where(User.username.in_(list(candidates)))))
    return [name for name in candidates if name not in taken][:count]


def _set_jwt_cookie(response: Response, user: User) -> str:
    """Ставит JWT в httpOnly-cookie (параметры — в core/cookies) и возвращает его.

    Веб токен из тела НЕ берёт и хранит только cookie — иначе любой XSS украл бы
    его из localStorage (CWE-522). Нативный мобильный клиент cookie между
    рестартами не держит, а SecureStore (Keychain/Keystore) аппаратно защищён —
    ему токен отдаём в теле по явному opt-in заголовку (см. `_wants_token_in_body`).
    """
    token = create_access_token(user.id, not_before=user.password_changed_at)
    set_auth_cookie(response, token)
    return token


# Заголовок-флаг: клиент (мобильный) явно просит вернуть JWT в теле ответа для
# хранения в защищённом сторе и отправки как Bearer. Браузерный фронт его НЕ
# шлёт, поэтому для веба поведение неизменно (cookie-only).
_TOKEN_HEADER = "X-Auth-Return-Token"


def _wants_token_in_body(flag: str | None) -> bool:
    # Явный opt-in (allow-list): токен в теле только при явном утвердительном
    # значении. Любое прочее (опечатки, "off" и т.п.) — cookie-only, как веб.
    return bool(flag) and flag.strip().lower() in ("1", "true", "yes", "on")


@router.get("/check-username")
async def check_username(
    request: Request,
    username: str,
    db: AsyncSession = Depends(get_db),
):
    if not await check_username_limiter.allow(f"ip:{_client_ip(request)}"):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Слишком много запросов, попробуйте позже",
        )
    taken = await db.scalar(select(User.id).where(User.username == username))
    if not taken:
        return {"available": True, "suggestions": []}
    suggestions = await _generate_suggestions(username, db)
    return {"available": False, "suggestions": suggestions}


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    x_auth_return_token: str | None = Header(default=None, alias=_TOKEN_HEADER),
):
    # Per-IP rate-limit против массового создания аккаунтов (CWE-770).
    # TODO (точка расширения): при необходимости добавить CAPTCHA на этом шаге.
    ip_key = f"register:{_client_ip(request)}"
    if not await register_ip_limiter.allow(ip_key):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Слишком много регистраций с этого адреса. Попробуйте позже.",
        )

    existing = await db.scalar(select(User).where(User.username == body.username))
    if existing:
        raise HTTPException(status_code=409, detail="Логин уже занят")

    user = User(
        username=body.username,
        display_name=body.display_name,
        password_hash=await hash_pin(body.pin),
        birthday=body.birthday,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)

    token = _set_jwt_cookie(response, user)
    return AuthResponse(
        user_id=str(user.id),
        access_token=token if _wants_token_in_body(x_auth_return_token) else None,
    )


def _account_locked(retry_after: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail="Аккаунт временно заблокирован из-за неудачных попыток входа.",
        headers={"Retry-After": str(retry_after)},
    )


async def _check_login_limits(db: AsyncSession, request: Request, username: str) -> None:
    locked_for = await login_throttle.check_locked(db, username)
    if locked_for is not None:
        raise _account_locked(locked_for)
    ip_key = f"ip:{_client_ip(request)}"
    if await pin_failure_ip_limiter.count(ip_key) >= pin_failure_ip_limiter.limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Слишком много неудачных попыток. Попробуйте позже.",
        )


async def _reject_login_attempt(
    db: AsyncSession, request: Request, username: str, detail: str
) -> NoReturn:
    await pin_failure_ip_limiter.record(f"ip:{_client_ip(request)}")
    locked_now, retry_after = await login_throttle.record_failure(db, username)
    if locked_now:
        raise _account_locked(retry_after)
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail)


async def _complete_login(
    db: AsyncSession, response: Response, user: User, return_token: str | None
) -> AuthResponse:
    await login_throttle.reset(db, user.username)
    await db.commit()
    await pin_failure_limiter.reset(f"user:{user.username.lower()}")
    token = _set_jwt_cookie(response, user)
    return AuthResponse(
        user_id=str(user.id),
        access_token=token if _wants_token_in_body(return_token) else None,
    )


async def _lock_user(db: AsyncSession, user_id: UUID) -> User | None:
    return await db.get(User, user_id, with_for_update=True, populate_existing=True)


@router.post("/pin", response_model=AuthResponse | TwoFactorChallenge)
async def login_by_pin(
    request: Request,
    body: AuthPinRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    x_auth_return_token: str | None = Header(default=None, alias=_TOKEN_HEADER),
):
    user = await db.scalar(select(User).where(User.username == body.username).with_for_update())
    await _check_login_limits(db, request, body.username)

    if user is None or user.is_bot:
        await dummy_verify()
        await _reject_login_attempt(db, request, body.username, "Неверные данные")
    if not await verify_pin(body.pin, user.password_hash):
        if is_legacy_pin_hash(user.password_hash):
            await dummy_verify()
        await _reject_login_attempt(db, request, body.username, "Неверные данные")

    await enforce_not_banned(db, user, commit_expiry=False)
    # Строка пользователя заблокирована до коммита входа или выдачи запроса 2FA.
    if is_legacy_pin_hash(user.password_hash):
        user.password_hash = await hash_pin(body.pin)
    if user.two_factor_enabled:
        challenge_token = two_factor.create_challenge(user)
        await db.commit()
        response.headers["Cache-Control"] = "no-store"
        return TwoFactorChallenge(challenge_token=challenge_token)

    return await _complete_login(db, response, user, x_auth_return_token)


@router.post("/2fa/setup")
async def setup_two_factor(
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    user = await _lock_user(db, user.id)
    if user is None or user.is_bot:
        raise HTTPException(status_code=401, detail="Пользователь не найден")
    if user.two_factor_enabled:
        raise HTTPException(status_code=409, detail="Двухфакторная защита уже включена")
    secret, otpauth_uri = two_factor.start_setup(user)
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"secret": secret, "otpauth_uri": otpauth_uri}


@router.post("/2fa/confirm")
async def confirm_two_factor(
    body: TwoFactorConfirmRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    user = await _lock_user(db, user.id)
    if user is None or user.is_bot:
        raise HTTPException(status_code=401, detail="Пользователь не найден")
    if user.two_factor_enabled:
        raise HTTPException(status_code=409, detail="Двухфакторная защита уже включена")
    secret = two_factor.read_secret(user, pending=True)
    if secret is None:
        raise HTTPException(status_code=409, detail="Начните настройку двухфакторной защиты заново")

    await _check_login_limits(db, request, user.username)
    if not await verify_pin(body.current_pin, user.password_hash):
        await _reject_login_attempt(db, request, user.username, "Неверный текущий PIN")
    timecode = two_factor.verify_totp(secret, body.code)
    if timecode is None:
        await _reject_login_attempt(db, request, user.username, "Неверный код подтверждения")

    user.two_factor_enabled = True
    user.two_factor_last_timecode = timecode
    backup_codes = two_factor.generate_backup_codes(user)
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"backup_codes": backup_codes}


@router.post("/2fa/disable", status_code=status.HTTP_204_NO_CONTENT)
async def disable_two_factor(
    body: TwoFactorDisableRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    user = await _lock_user(db, user.id)
    if user is None or user.is_bot:
        raise HTTPException(status_code=401, detail="Пользователь не найден")
    if not user.two_factor_enabled:
        raise HTTPException(status_code=409, detail="Двухфакторная защита уже выключена")

    await _check_login_limits(db, request, user.username)
    if not await verify_pin(body.current_pin, user.password_hash):
        await _reject_login_attempt(db, request, user.username, "Неверный текущий PIN")
    if not two_factor.verify_second_factor(user, body.code):
        await _reject_login_attempt(db, request, user.username, "Неверный или использованный код")

    user.two_factor_enabled = False
    user.two_factor_secret_encrypted = None
    user.two_factor_backup_codes_hash = []
    user.two_factor_last_timecode = None
    await db.commit()


@router.post("/2fa/verify", response_model=AuthResponse)
async def verify_two_factor_login(
    body: TwoFactorVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    x_auth_return_token: str | None = Header(default=None, alias=_TOKEN_HEADER),
):
    expired = HTTPException(status_code=410, detail="Срок подтверждения истёк. Войдите заново.")
    decoded = two_factor.decode_challenge(body.challenge_token)
    if decoded is None:
        raise expired
    user_id, version = decoded
    user = await _lock_user(db, user_id)
    if user is None or user.is_bot or not user.two_factor_enabled:
        raise expired
    if two_factor.challenge_version(user) != version:
        raise expired

    await enforce_not_banned(db, user, commit_expiry=False)
    await _check_login_limits(db, request, user.username)
    if not two_factor.verify_second_factor(user, body.code):
        await _reject_login_attempt(db, request, user.username, "Неверный или использованный код")

    response.headers["Cache-Control"] = "no-store"
    return await _complete_login(db, response, user, x_auth_return_token)


@router.post("/ws-ticket")
async def issue_ws_ticket(user: User = Depends(get_current_user)):
    """Выдать одноразовый короткоживущий тикет для WebSocket-handshake.

    Клиент открывает WS с `?ticket=<value>` вместо `?token=<JWT>`, чтобы
    долгоживущий JWT не попадал в URL/логи/Referer/историю браузера.
    """
    ticket, expires_in = await ws_ticket_store.issue(user.id)
    return {"ticket": ticket, "expires_in": expires_in}


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    response: Response,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    # Logout-everywhere: сдвигаем password_changed_at, чтобы любые ранее
    # выпущенные JWT этого пользователя перестали приниматься.
    user.password_changed_at = datetime.now(timezone.utc)
    await db.commit()
    clear_auth_cookie(response)


@router.post("/invite", response_model=JoinByInviteResponse, status_code=status.HTTP_201_CREATED)
async def join_by_invite(
    body: JoinByInviteRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    x_auth_return_token: str | None = Header(default=None, alias=_TOKEN_HEADER),
):
    await invite_ip_limiter.enforce(f"ip:{_client_ip(request)}")
    invite = await lock_active_invite(db, body.token)

    display_name = body.display_name.strip()
    if not display_name:
        raise HTTPException(status_code=422, detail="Введите ваше имя")
    # При переводе в нижний регистр длина строки Unicode может увеличиться.
    username = display_name.lower().replace(" ", "_")[:64]
    if await db.scalar(select(User.id).where(User.username == username)):
        suggestions = await _generate_suggestions(username, db, count=1)
        if not suggestions:
            raise HTTPException(status_code=409, detail="Не удалось подобрать логин. Измените имя.")
        username = suggestions[0]

    user = User(
        username=username,
        display_name=display_name,
        password_hash=await hash_pin(body.pin),
        birthday=body.birthday,
    )
    db.add(user)
    await db.flush()

    membership = Membership(user_id=user.id, family_id=invite.family_id, role=Role.MEMBER)
    db.add(membership)
    await db.flush()

    from app.services.roles import assign_default_roles_on_join

    await assign_default_roles_on_join(db, membership)

    consume_invite(invite)
    await db.commit()

    from app.ws.manager import ws_manager
    await ws_manager.broadcast_to_family(
        invite.family_id,
        {
            "type": "member_joined",
            "user_id": str(user.id),
            "display_name": user.display_name,
        },
    )

    token = _set_jwt_cookie(response, user)
    return JoinByInviteResponse(
        user_id=user.id,
        family_id=invite.family_id,
        access_token=token if _wants_token_in_body(x_auth_return_token) else None,
    )
