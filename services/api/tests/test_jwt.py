from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import jwt

from app.core import jwt as session_jwt


def test_accepts_existing_python_jose_session(monkeypatch):
    monkeypatch.setattr(session_jwt, "SECRET_KEY", "lentik-jwt-compatibility-fixture-key")
    # Выпущен python-jose 3.5.0 с тестовым ключом.
    legacy_token = (
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
        "eyJzdWIiOiJhYWJlMWMyNC1lYTBlLTQwNzQtOTE2Yi02Mjk2MWFjNDUxZWUiLCJpYXQiOjE3NjAwMDAwMDAsImV4cCI6NDA3MDkwODgwMH0."
        "yoZvmV_4pWHMlIUvQxw_vnKVckTKWoGlJYBG7CwAwqo"
    )

    assert session_jwt.decode_access_token(legacy_token) == (
        UUID("aabe1c24-ea0e-4074-916b-62961ac451ee"),
        datetime.fromtimestamp(1760000000, tz=timezone.utc),
    )


def test_accepts_session_issued_immediately_after_pin_change():
    user_id = uuid4()
    pin_changed_at = datetime.now(timezone.utc) + timedelta(seconds=5)
    token = session_jwt.create_access_token(user_id, not_before=pin_changed_at)

    expected_iat = (pin_changed_at + timedelta(seconds=1)).replace(microsecond=0)
    assert session_jwt.decode_access_token(token) == (user_id, expected_iat)


def test_rejects_expired_session():
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(uuid4()),
        "iat": now - timedelta(minutes=2),
        "exp": now - timedelta(minutes=1),
    }
    token = jwt.encode(payload, session_jwt.SECRET_KEY, algorithm="HS256")

    assert session_jwt.decode_access_token(token) is None


def test_rejects_session_issued_beyond_pin_clock_skew():
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(uuid4()),
        "iat": now + timedelta(minutes=1),
        "exp": now + timedelta(minutes=2),
    }
    token = jwt.encode(payload, session_jwt.SECRET_KEY, algorithm="HS256")

    assert session_jwt.decode_access_token(token) is None
