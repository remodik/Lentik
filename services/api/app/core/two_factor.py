"""Настройка TOTP и проверка второго фактора."""

import json
import re
from base64 import urlsafe_b64encode
from hashlib import sha256
from hmac import compare_digest
from secrets import token_hex
from uuid import UUID

import pyotp
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import settings
from app.models.user import User

SETUP_TTL = 600
CHALLENGE_TTL = 300


def _fernet(purpose: bytes) -> Fernet:
    key = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=b"lentik/2fa/v1/" + purpose,
    ).derive(settings.jwt_secret.encode())
    return Fernet(urlsafe_b64encode(key))


def start_setup(user: User) -> tuple[str, str]:
    secret = pyotp.random_base32()
    user.two_factor_secret_encrypted = (
        _fernet(b"totp").encrypt(secret.encode()).decode()
    )
    uri = pyotp.TOTP(secret).provisioning_uri(name=user.username, issuer_name="Lentik")
    return secret, uri


def read_secret(user: User, *, pending: bool = False) -> str | None:
    if user.two_factor_secret_encrypted is None:
        return None
    try:
        return (
            _fernet(b"totp")
            .decrypt(
                user.two_factor_secret_encrypted, ttl=SETUP_TTL if pending else None
            )
            .decode()
        )
    except InvalidToken:
        return None


def verify_totp(secret: str, code: str) -> int | None:
    if not re.fullmatch(r"[0-9]{6}", code):
        return None
    try:
        return pyotp.TOTP(secret).verify_and_get_timecode(code, valid_window=1)
    except pyotp.OTPVerificationError:
        return None


def _backup_hash(code: str) -> str:
    return sha256(code.encode()).hexdigest()


def generate_backup_codes(user: User) -> list[str]:
    codes = [token_hex(8).upper() for _ in range(8)]
    user.two_factor_backup_codes_hash = [_backup_hash(code) for code in codes]
    return [f"{code[:8]}-{code[8:]}" for code in codes]


def verify_second_factor(user: User, code: str) -> bool:
    """Списывает код в транзакции вызывающего кода, которая блокирует строку пользователя."""
    code = code.strip()
    if re.fullmatch(r"[0-9]{6}", code):
        secret = read_secret(user)
        timecode = verify_totp(secret, code) if secret else None
        last_timecode = user.two_factor_last_timecode
        if timecode is None or (
            last_timecode is not None and timecode <= last_timecode
        ):
            return False
        user.two_factor_last_timecode = timecode
        return True

    normalized = code.replace("-", "").upper()
    if not re.fullmatch(r"[0-9A-F]{16}", normalized):
        return False
    candidate = _backup_hash(normalized)
    remaining = [
        saved
        for saved in user.two_factor_backup_codes_hash
        if not compare_digest(saved, candidate)
    ]
    if len(remaining) == len(user.two_factor_backup_codes_hash):
        return False
    user.two_factor_backup_codes_hash = remaining
    return True


def challenge_version(user: User) -> str:
    """Привязывает запрос входа к текущему PIN, сессиям и настройке TOTP."""
    state = f"{user.password_changed_at.isoformat()}:{user.two_factor_secret_encrypted}"
    return sha256(state.encode()).hexdigest()


def create_challenge(user: User) -> str:
    payload = json.dumps([str(user.id), challenge_version(user)])
    return _fernet(b"login").encrypt(payload.encode()).decode()


def decode_challenge(token: str) -> tuple[UUID, str] | None:
    try:
        payload = json.loads(
            _fernet(b"login").decrypt(token, ttl=CHALLENGE_TTL)
        )
        if not isinstance(payload, list) or len(payload) != 2:
            return None
        user_id, version = payload
        if not isinstance(user_id, str) or not isinstance(version, str):
            return None
        return UUID(user_id), version
    except (InvalidToken, ValueError, TypeError):
        return None
