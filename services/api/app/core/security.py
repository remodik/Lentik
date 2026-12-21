from anyio import CapacityLimiter, to_thread
from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError
from passlib.hash import pbkdf2_sha256

_pin_hasher = PasswordHasher(type=Type.ID)
_PBKDF2_PREFIX = "$pbkdf2-sha256$"

# Ограничиваем число одновременных проверок на процесс: Argon2id использует
# 64 МиБ на операцию. Сами проверки выполняются вне цикла событий.
_pin_workers = CapacityLimiter(4)


async def hash_pin(pin: str) -> str:
    return await to_thread.run_sync(_pin_hasher.hash, str(pin), limiter=_pin_workers)


def is_legacy_pin_hash(secret_hash: str) -> bool:
    return secret_hash.startswith(_PBKDF2_PREFIX)


def _verify_pin(pin: str, secret_hash: str) -> bool:
    try:
        if is_legacy_pin_hash(secret_hash):
            return pbkdf2_sha256.verify(pin, secret_hash)
        if secret_hash.startswith("$argon2id$"):
            return _pin_hasher.verify(secret_hash, pin)
    except (InvalidHashError, VerificationError, ValueError):
        return False
    return False


async def verify_pin(pin: str, secret_hash: str) -> bool:
    return await to_thread.run_sync(_verify_pin, str(pin), secret_hash, limiter=_pin_workers)


# Фиктивная проверка заставляет запросы с неизвестным логином выполнять
# такую же дорогую операцию, как проверка PIN обычного аккаунта.
_DUMMY_HASH = _pin_hasher.hash("0000")


async def dummy_verify() -> None:
    await verify_pin("0000", _DUMMY_HASH)
