import pytest

from app.core import rate_limit
from app.models.chat import Chat

from .conftest import add_member, auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_invalid_invites_count_toward_ip_limit(client, monkeypatch):
    monkeypatch.setattr(rate_limit.invite_ip_limiter, "limit", 1)
    payload = {
        "token": "test-invite-a",
        "display_name": "Новый участник",
        "pin": "1234",
        "birthday": "1990-01-01",
    }
    assert (await client.post("/auth/invite", json=payload)).status_code == 404
    payload["token"] = "test-invite-b"
    assert (await client.post("/auth/invite", json=payload)).status_code == 429


@pytest.mark.parametrize(
    ("route", "limiter"),
    [
        ("messages", rate_limit.chat_send_limiter),
        ("gallery", rate_limit.gallery_upload_limiter),
        ("expenses", rate_limit.expense_create_limiter),
        ("budget/transactions", rate_limit.expense_create_limiter),
    ],
)
async def test_mutation_limit_is_per_account(db, client, monkeypatch, route, limiter):
    monkeypatch.setattr(limiter, "limit", 1)
    owner = await make_user(db, "limit_owner")
    member = await make_user(db, "limit_member")
    family = await make_family(db, owner)
    await add_member(db, family.id, member)
    family_path = f"/families/{family.id}"

    if route == "messages":
        chat = Chat(family_id=family.id, name="general", created_by=owner.id)
        db.add(chat)
        await db.flush()
        path = f"{family_path}/chats/{chat.id}/messages"
        payload = {"json": {"text": "Привет!"}}
    else:
        path = f"{family_path}/{route}"
        payload = {
            "gallery": {"files": {"file": ("note.txt", b"note", "text/plain")}},
            "expenses": {
                "json": {
                    "title": "Покупка",
                    "amount": "10.00",
                    "paid_by": str(owner.id),
                    "splits": [{"user_id": str(owner.id), "share": "10.00"}],
                }
            },
            "budget/transactions": {
                "json": {
                    "type": "expense",
                    "category": "groceries",
                    "amount": "10.00",
                    "occurred_on": "2026-01-01",
                }
            },
        }[route]

    owner_headers = auth(token_for(owner))
    first = await client.post(path, headers=owner_headers, **payload)
    assert first.status_code == 201, first.text
    assert (await client.post(path, headers=owner_headers, **payload)).status_code == 429
    member_response = await client.post(path, headers=auth(token_for(member)), **payload)
    assert member_response.status_code == 201, member_response.text
