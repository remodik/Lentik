"""Подбор доступного логина при регистрации и принятии приглашения."""

from uuid import UUID

import pytest

from app.models.user import User
from app.routers.auth import _generate_suggestions

from .conftest import auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_username_suggestions_respect_count_and_case(db, client):
    await make_user(db, username="UserName")
    check = await client.get("/auth/check-username", params={"username": "username"})
    assert check.json()["available"] is True
    assert await _generate_suggestions("UserName", db, count=0) == []
    assert await _generate_suggestions("UserName", db, count=-1) == []
    names = await _generate_suggestions("UserName", db, count=25)
    assert len(set(names)) == len(names) == 25
    assert all(name.startswith("UserName_") for name in names)


@pytest.mark.parametrize("name", ["я" * 64, "А", "İ" * 64])
async def test_invite_login_fits_username_limits(db, client, name):
    owner = await make_user(db, username="я" * 64)
    family = await make_family(db, owner)
    invite = await client.post(
        "/invites", headers=auth(token_for(owner)), json={"family_id": str(family.id)}
    )
    assert invite.status_code == 201
    payload = {
        "token": invite.json()["token"],
        "display_name": name,
        "pin": "1234",
        "birthday": "1990-01-01",
    }
    # После ошибки исправленную форму можно отправить с тем же приглашением.
    invalid = await client.post("/auth/invite", json={**payload, "display_name": "  "})
    assert invalid.status_code == 422
    result = await client.post("/auth/invite", json=payload)
    assert result.status_code == 201
    user = await db.get(User, UUID(result.json()["user_id"]))
    assert 1 <= len(user.username) <= 64
    assert user.username != owner.username
    assert user.display_name == name
    login = await client.post("/auth/pin", json={"username": user.username, "pin": "1234"})
    assert login.status_code == 200
