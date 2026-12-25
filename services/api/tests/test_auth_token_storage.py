"""Проверки выдачи и срока жизни JWT, а также обновления хэша PIN при входе."""

from __future__ import annotations

from datetime import datetime, timezone
from http.cookies import SimpleCookie
from uuid import UUID, uuid4

import jwt
import pytest
from passlib.hash import pbkdf2_sha256

from app.core.config import Settings, settings
from app.core.jwt import COOKIE_NAME, decode_access_token
from app.core.security import verify_pin
from app.models.user import User

from .conftest import make_user

@pytest.mark.asyncio(loop_scope="session")
async def test_register_sets_cookie_without_token_in_body(db, client):
    resp = await client.post(
        "/auth/register",
        json={
            "username": "no_leak_user",
            "display_name": "Без утечки",
            "pin": "1234",
            "birthday": "1990-01-01",
        },
    )
    assert resp.status_code == 201, resp.text

    body = resp.json()
    # access_token либо отсутствует, либо пустой — но не реальный JWT.
    assert not body.get("access_token")

    # Токен пришёл httpOnly-cookie.
    assert COOKIE_NAME in resp.cookies
    set_cookie = resp.headers.get("set-cookie", "")
    assert "httponly" in set_cookie.lower()
    assert SimpleCookie(set_cookie)[COOKIE_NAME]["max-age"] == str(7 * 24 * 60 * 60)
    token = resp.cookies[COOKIE_NAME]
    claims = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"], leeway=1)
    assert claims["exp"] - claims["iat"] == 7 * 24 * 60 * 60
    assert decode_access_token(token)[0] == UUID(body["user_id"])
    user = await db.get(User, UUID(body["user_id"]))
    assert user.password_hash.startswith("$argon2id$")


@pytest.mark.asyncio(loop_scope="session")
async def test_login_returns_no_token_in_body(db, client):
    registration = await client.post(
        "/auth/register",
        json={
            "username": "login_user",
            "display_name": "Логин",
            "pin": "1234",
            "birthday": "1990-01-01",
        },
    )
    assert registration.status_code == 201, registration.text
    resp = await client.post(
        "/auth/pin",
        json={"username": "login_user", "pin": "1234"},
    )
    assert resp.status_code == 200, resp.text
    assert not resp.json().get("access_token")
    assert COOKIE_NAME in resp.cookies


@pytest.mark.asyncio(loop_scope="session")
async def test_login_upgrades_legacy_pin_only_after_success(db, client):
    user = await make_user(db, "legacy_pin")
    legacy_hash = pbkdf2_sha256.hash("1234")
    user.password_hash = legacy_hash
    await db.commit()
    password_changed_at = user.password_changed_at

    failed = await client.post("/auth/pin", json={"username": user.username, "pin": "9999"})
    assert failed.status_code == 401
    await db.refresh(user)
    assert user.password_hash == legacy_hash

    for _ in range(2):
        logged_in = await client.post("/auth/pin", json={"username": user.username, "pin": "1234"})
        assert logged_in.status_code == 200, logged_in.text
        assert decode_access_token(logged_in.cookies[COOKIE_NAME])[0] == user.id
        await db.refresh(user)
        assert user.password_hash.startswith("$argon2id$")
        assert user.password_changed_at == password_changed_at
        assert await verify_pin("1234", user.password_hash)


@pytest.mark.asyncio(loop_scope="session")
async def test_configured_jwt_ttl_applies_to_token_and_cookie(client, monkeypatch):
    monkeypatch.setenv("JWT_EXPIRE_MINUTES", "45")
    monkeypatch.setattr(settings, "jwt_expire_minutes", Settings().jwt_expire_minutes)
    registration = await client.post(
        "/auth/register",
        json={
            "username": "custom_ttl",
            "display_name": "Свой срок",
            "pin": "1234",
            "birthday": "1990-01-01",
        },
    )
    assert registration.status_code == 201, registration.text
    cookie = SimpleCookie(registration.headers["set-cookie"])[COOKIE_NAME]
    claims = jwt.decode(cookie.value, settings.jwt_secret, algorithms=["HS256"], leeway=1)
    assert claims["exp"] - claims["iat"] == 45 * 60
    assert cookie["max-age"] == str(45 * 60)


@pytest.mark.parametrize(
    ("algorithm", "expires_in"),
    [("HS384", 60), ("HS256", -10), ("HS256", None)],
)
def test_decode_rejects_wrong_algorithm_expired_or_missing_exp(algorithm, expires_in, monkeypatch):
    signing_key = "test-signing-key-" * 4
    monkeypatch.setattr("app.core.jwt.SECRET_KEY", signing_key)
    now = int(datetime.now(timezone.utc).timestamp())
    claims = {"sub": str(uuid4()), "iat": now - 60}
    if expires_in is not None:
        claims["exp"] = now + expires_in
    token = jwt.encode(claims, signing_key, algorithm=algorithm)
    assert decode_access_token(token) is None


@pytest.mark.asyncio(loop_scope="session")
async def test_long_taken_username_has_distinct_valid_suggestions(db, client):
    username = "x" * 64
    await make_user(db, username=username)
    response = await client.get("/auth/check-username", params={"username": username})
    assert response.status_code == 200
    assert response.json()["available"] is False
    suggestions = response.json()["suggestions"]
    assert len(set(suggestions)) == len(suggestions) == 3
    assert all(2 <= len(name) <= 64 and name != username for name in suggestions)
