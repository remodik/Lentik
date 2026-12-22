from time import time
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pyotp
import pytest

from app.core.two_factor import _fernet, decode_challenge
from app.models.login_throttle import LoginThrottle
from app.services.login_throttle import MAX_FAILS
from tests.conftest import auth, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def setup_for(client, db, username):
    user = await make_user(db, username)
    headers = auth(token_for(user))
    response = await client.post("/auth/2fa/setup", headers=headers)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    secret = response.json()["secret"]
    uri = urlsplit(response.json()["otpauth_uri"])
    assert (uri.scheme, uri.netloc, uri.path) == (
        "otpauth",
        "totp",
        f"/Lentik:{username}",
    )
    assert parse_qs(uri.query) == {"secret": [secret], "issuer": ["Lentik"]}
    return user, headers, pyotp.TOTP(secret)


async def issue_challenge(client, username):
    response = await client.post(
        "/auth/pin", json={"username": username, "pin": "1234"}
    )
    assert response.status_code == 200
    assert "set-cookie" not in response.headers
    assert response.headers["cache-control"] == "no-store"
    assert set(response.json()) == {"requires_2fa", "challenge_token"}
    assert response.json()["requires_2fa"] is True
    return response.json()["challenge_token"]


async def verify(client, challenge, code):
    return await client.post(
        "/auth/2fa/verify", json={"challenge_token": challenge, "code": code}
    )


async def test_two_factor_lifecycle(client, db, monkeypatch):
    user, headers, totp = await setup_for(client, db, "twofactor")
    await db.refresh(user)
    assert not user.two_factor_enabled
    assert user.two_factor_secret_encrypted
    assert totp.secret not in user.two_factor_secret_encrypted
    assert (await client.get("/me", headers=headers)).json()[
        "two_factor_enabled"
    ] is False
    response = await client.post(
        "/auth/pin", json={"username": user.username, "pin": "1234"}
    )
    assert response.status_code == 200
    assert "httponly" in response.headers["set-cookie"].lower()
    client.cookies.clear()

    # Подтверждаем предыдущим кодом и входим текущим. Оба окна должны приниматься.
    now = time()
    monkeypatch.setattr("pyotp.totp.time", SimpleNamespace(time=lambda: now))
    confirm = {"current_pin": "1234", "code": totp.at(now - 30)}
    response = await client.post(
        "/auth/2fa/confirm", headers=headers, json={**confirm, "current_pin": "9999"}
    )
    assert response.status_code == 401
    response = await client.post("/auth/2fa/confirm", headers=headers, json=confirm)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    codes = response.json()["backup_codes"]
    assert len(set(codes)) == 8
    await db.refresh(user)
    assert len(user.two_factor_backup_codes_hash) == 8
    assert all(len(value) == 64 for value in user.two_factor_backup_codes_hash)
    assert (await client.get("/me", headers=headers)).json()[
        "two_factor_enabled"
    ] is True
    assert (await client.post("/auth/2fa/setup", headers=headers)).status_code == 409
    assert (
        await client.post("/auth/2fa/confirm", headers=headers, json=confirm)
    ).status_code == 409

    challenge = await issue_challenge(client, user.username)
    assert (await client.get("/me", headers=auth(challenge))).status_code == 401
    assert (await verify(client, token_for(user), totp.now())).status_code == 410
    wrong = await verify(client, challenge, "ZZZZZZZZ-ZZZZZZZZ")
    assert wrong.status_code == 401
    assert "set-cookie" not in wrong.headers
    assert (await db.get(LoginThrottle, user.username)).fail_count == 2

    response = await verify(client, challenge, totp.at(now))
    assert response.status_code == 200
    assert "lentik_token=" in response.headers["set-cookie"]
    assert "httponly" in response.headers["set-cookie"].lower()
    assert response.json()["access_token"] is None
    assert (await client.get("/me")).status_code == 200
    assert await db.get(LoginThrottle, user.username) is None
    client.cookies.clear()

    challenge = await issue_challenge(client, user.username)
    assert (await verify(client, challenge, totp.at(now))).status_code == 401
    response = await verify(client, challenge, codes[0].lower().replace("-", ""))
    assert response.status_code == 200
    assert (await verify(client, challenge, codes[0])).status_code == 401
    await db.refresh(user)
    assert len(user.two_factor_backup_codes_hash) == 7

    response = await client.post(
        "/auth/2fa/disable", json={"current_pin": "1234", "code": codes[0]}
    )
    assert response.status_code == 401
    response = await client.post(
        "/auth/2fa/disable", json={"current_pin": "1234", "code": codes[1]}
    )
    assert response.status_code == 204
    await db.refresh(user)
    assert not user.two_factor_enabled
    assert user.two_factor_secret_encrypted is None
    assert user.two_factor_backup_codes_hash == []
    assert (await verify(client, challenge, codes[2])).status_code == 410

    client.cookies.clear()
    response = await client.post(
        "/auth/pin", json={"username": user.username, "pin": "1234"}
    )
    assert response.status_code == 200
    assert response.json()["user_id"] == str(user.id)
    assert "lentik_token=" in response.headers["set-cookie"]


async def test_new_pin_challenges_do_not_reset_throttle(client, db):
    user, headers, totp = await setup_for(client, db, "twofactor_throttle")
    response = await client.post(
        "/auth/2fa/confirm",
        headers=headers,
        json={"current_pin": "1234", "code": totp.now()},
    )
    assert response.status_code == 200
    for attempt in range(MAX_FAILS):
        challenge = await issue_challenge(client, user.username)
        response = await verify(client, challenge, "invalid-code")
        assert response.status_code == (429 if attempt == MAX_FAILS - 1 else 401)

    response = await verify(client, challenge, "invalid-code")
    assert response.status_code == 429
    assert int(response.headers["retry-after"]) > 0
    response = await client.post(
        "/auth/pin", json={"username": user.username, "pin": "1234"}
    )
    assert response.status_code == 429


async def test_login_challenge_expires(client, db):
    user, headers, totp = await setup_for(client, db, "twofactor_expired")
    response = await client.post(
        "/auth/2fa/confirm",
        headers=headers,
        json={"current_pin": "1234", "code": totp.now()},
    )
    backup_code = response.json()["backup_codes"][0]
    challenge = await issue_challenge(client, user.username)
    cipher = _fernet(b"login")
    expired = cipher.encrypt_at_time(
        cipher.decrypt(challenge), int(time()) - 301
    ).decode()
    assert (await verify(client, expired, backup_code)).status_code == 410
    await db.refresh(user)
    assert len(user.two_factor_backup_codes_hash) == 8


async def test_malformed_challenge_is_rejected(client):
    cipher = _fernet(b"login")
    for payload in (
        b"invalid json",
        b"null",
        b'["invalid-uuid", "version"]',
        b'[1, "version"]',
        b'["00000000-0000-0000-0000-000000000000", null]',
        b'{"00000000-0000-0000-0000-000000000000":0, "version":1}',
    ):
        challenge = cipher.encrypt(payload).decode()
        assert decode_challenge(challenge) is None
        response = await verify(client, challenge, "000000")
        assert response.status_code == 410
        assert "set-cookie" not in response.headers


async def test_invite_requires_completed_two_factor_login(client, db):
    owner = await make_user(db, "invite_owner")
    headers = auth(token_for(owner))
    family = await client.post("/families", json={"name": "Семья"}, headers=headers)
    assert family.status_code == 201
    invite = await client.post(
        "/invites",
        headers=headers,
        json={"family_id": family.json()["id"], "expires_in_hours": 72, "max_uses": 1},
    )
    assert invite.status_code == 201
    join = {"token": invite.json()["token"]}
    user, headers, totp = await setup_for(client, db, "invite_guest")
    confirm = await client.post(
        "/auth/2fa/confirm",
        headers=headers,
        json={"current_pin": "1234", "code": totp.now()},
    )
    assert confirm.status_code == 200
    client.cookies.clear()
    challenge = await issue_challenge(client, user.username)
    assert (await client.post("/families/join", json=join)).status_code == 401
    result = await verify(client, challenge, confirm.json()["backup_codes"][0])
    assert result.status_code == 200
    joined = await client.post("/families/join", json=join)
    assert joined.status_code == 200
    assert joined.json()["family_id"] == family.json()["id"]
