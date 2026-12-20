import time
from asyncio import Lock
from collections import defaultdict, deque
from uuid import uuid4

from fastapi import HTTPException, status

from app.core import redis_client


# Удаление старых событий, проверка лимита и запись выполняются атомарно.
_REDIS_ALLOW = """
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then
    return 0
end
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4])
redis.call('EXPIRE', KEYS[1], ARGV[5])
return 1
"""


class SlidingWindowLimiter:
    """Sliding-window counter.

    Если сконфигурирован Redis (`REDIS_URL`) — счётчик общий для всех инстансов
    и переживает рестарт (P3). Иначе — in-memory per-process защитный «пол»
    против неаутентифицированного перебора.
    """

    def __init__(self, limit: int, window_seconds: float, *, name: str) -> None:
        self.limit = limit
        self.window = window_seconds
        self.name = name
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    # ── Redis-бэкенд (sorted set как скользящее окно) ───────────────────────

    def _rkey(self, key: str) -> str:
        return f"rl:{self.name}:{key}"

    async def _redis_count(self, r, key: str) -> int:
        now = time.time()
        rk = self._rkey(key)
        await r.zremrangebyscore(rk, 0, now - self.window)
        return int(await r.zcard(rk))

    async def _redis_record(self, r, key: str) -> int:
        now = time.time()
        rk = self._rkey(key)
        pipe = r.pipeline()
        pipe.zremrangebyscore(rk, 0, now - self.window)
        # member уникален, чтобы одинаковые таймстемпы не схлопывались.
        pipe.zadd(rk, {uuid4().hex: now})
        pipe.zcard(rk)
        pipe.expire(rk, int(self.window) + 1)
        res = await pipe.execute()
        return int(res[2])

    # ── Публичный интерфейс ─────────────────────────────────────────────────

    async def allow(self, key: str) -> bool:
        r = await redis_client.get_redis()
        if r is not None:
            now = time.time()
            allowed = await r.eval(
                _REDIS_ALLOW,
                1,
                self._rkey(key),
                now - self.window,
                self.limit,
                now,
                uuid4().hex,
                int(self.window) + 1,
            )
            return bool(allowed)
        async with self._lock:
            now = time.monotonic()
            dq = self._trim(key, now)
            if len(dq) >= self.limit:
                return False
            dq.append(now)
            return True

    async def enforce(self, key: str) -> None:
        if not await self.allow(key):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Слишком много запросов. Попробуйте позже.",
            )

    async def record(self, key: str) -> int:
        r = await redis_client.get_redis()
        if r is not None:
            return await self._redis_record(r, key)
        async with self._lock:
            now = time.monotonic()
            dq = self._trim(key, now)
            dq.append(now)
            return len(dq)

    async def count(self, key: str) -> int:
        r = await redis_client.get_redis()
        if r is not None:
            return await self._redis_count(r, key)
        async with self._lock:
            now = time.monotonic()
            dq = self._trim(key, now)
            return len(dq)

    async def reset(self, key: str) -> None:
        r = await redis_client.get_redis()
        if r is not None:
            await r.delete(self._rkey(key))
            return
        async with self._lock:
            self._events.pop(key, None)

    # ── In-memory helper ────────────────────────────────────────────────────

    def _trim(self, key: str, now: float) -> deque[float]:
        dq = self._events[key]
        while dq and dq[0] <= now - self.window:
            dq.popleft()
        if not dq and key in self._events:
            del self._events[key]
            dq = self._events[key]
        return dq


# /auth/pin: max 5 неудач за 15 минут per-username, 20 — per-IP
pin_failure_limiter = SlidingWindowLimiter(limit=5, window_seconds=15 * 60, name="pin_user")
pin_failure_ip_limiter = SlidingWindowLimiter(limit=20, window_seconds=15 * 60, name="pin_ip")

# /auth/check-username: max 30 запросов в минуту per-IP
check_username_limiter = SlidingWindowLimiter(limit=30, window_seconds=60, name="check_username")

# /auth/register: max 10 регистраций за час с одного IP
register_ip_limiter = SlidingWindowLimiter(limit=10, window_seconds=3600, name="register_ip")

# /e2ee/mailbox (POST): max 30 запросов за 5 минут per-sender. Один запрос
# уже несёт до 500 блобов — лимит на частоту запросов, а не на items, не даёт
# засыпать чужие устройства бесконечным потоком key-exchange мусора (DoS на
# чтение: жертва не успевает ack'ать быстрее, чем прилетает новое).
e2ee_mailbox_limiter = SlidingWindowLimiter(limit=30, window_seconds=300, name="e2ee_mailbox")


# Присоединение новых пользователей — по IP. Операции после входа — по
# аккаунту независимо от семьи, чтобы общий IP не делил лимит между людьми.
invite_ip_limiter = SlidingWindowLimiter(limit=20, window_seconds=60, name="invite_ip")
chat_send_limiter = SlidingWindowLimiter(limit=60, window_seconds=60, name="chat_send")
gallery_upload_limiter = SlidingWindowLimiter(limit=30, window_seconds=60, name="gallery_upload")
expense_create_limiter = SlidingWindowLimiter(limit=30, window_seconds=60, name="expense_create")
