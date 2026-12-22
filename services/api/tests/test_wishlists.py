import json
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import delete
from starlette.websockets import WebSocket

from app.models.membership import Membership
from app.ws.manager import ws_manager

from .conftest import add_member, auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest_asyncio.fixture(loop_scope="session")
async def household(db):
    owner = await make_user(db, "wish_owner")
    buyer = await make_user(db, "wish_buyer")
    other = await make_user(db, "wish_other")
    outsider = await make_user(db, "wish_outsider")
    family = await make_family(db, owner)
    await add_member(db, family.id, buyer)
    await add_member(db, family.id, other)
    second_family = await make_family(db, outsider)
    await add_member(db, second_family.id, buyer)
    await db.commit()
    return family, second_family, owner, buyer, other, outsider


def headers(user):
    return auth(token_for(user))


async def test_reservation_is_hidden_from_owner_in_all_json_responses(
    client, household, db
):
    family, _, owner, buyer, other, _ = household
    root = f"/families/{family.id}/wishlists"
    gift = {
        "title": "Книга",
        "price_estimate": "1200.50",
        "url": "https://example.com/book",
    }
    created = await client.post(root, json=gift, headers=headers(owner))
    assert created.status_code == 201, created.text
    item_id = created.json()["id"]
    path = f"{root}/{item_id}"

    assert (
        await client.post(f"{path}/reserve", headers=headers(owner))
    ).status_code == 400
    assert (
        await client.delete(f"{path}/reserve", headers=headers(owner))
    ).status_code == 400
    reserved = await client.post(f"{path}/reserve", headers=headers(buyer))
    assert reserved.status_code == 200
    assert reserved.json()["is_reserved"] is True
    assert reserved.json()["reserved_by_user_id"] == str(buyer.id)
    assert (
        await client.post(f"{path}/reserve", headers=headers(other))
    ).status_code == 409
    assert (
        await client.delete(f"{path}/reserve", headers=headers(other))
    ).status_code == 409

    own_list = await client.get(
        root, params={"member_id": owner.id}, headers=headers(owner)
    )
    all_wishes = await client.get(root, headers=headers(owner))
    own_item = await client.get(path, headers=headers(owner))
    updated = await client.put(
        path, json={**gift, "priority": "high"}, headers=headers(owner)
    )
    for response in (own_list, all_wishes, own_item, updated):
        assert response.status_code == 200, response.text
        payload = response.json()
        item = payload[0] if isinstance(payload, list) else payload
        assert item["reserved_by_user_id"] is None
        assert item["is_reserved"] is False
    assert "no-store" in own_list.headers["cache-control"]

    family_view = await client.get(
        root, params={"member_id": owner.id}, headers=headers(other)
    )
    assert family_view.json()[0]["reserved_by_user_id"] == str(buyer.id)
    assert family_view.json()[0]["is_reserved"] is True
    empty = await client.get(
        root, params={"member_id": buyer.id}, headers=headers(other)
    )
    assert empty.json() == []
    removed = await client.delete(f"{path}/reserve", headers=headers(buyer))
    assert removed.status_code == 200
    assert removed.json()["is_reserved"] is False

    assert (
        await client.post(f"{path}/reserve", headers=headers(buyer))
    ).status_code == 200
    await db.execute(
        delete(Membership).where(
            Membership.family_id == family.id, Membership.user_id == buyer.id
        )
    )
    await db.commit()
    assert (await client.get(path, headers=headers(other))).json()[
        "is_reserved"
    ] is False
    assert (await client.delete(path, headers=headers(owner))).status_code == 204


async def test_wishlists_reject_cross_family_access_and_foreign_edits(
    client, household
):
    family, second, owner, buyer, _, outsider = household
    root = f"/families/{family.id}/wishlists"
    create = await client.post(root, json={"title": "Часы"}, headers=headers(owner))
    path = f"{root}/{create.json()['id']}"
    other_path = f"/families/{second.id}/wishlists/{create.json()['id']}"
    for method, suffix, payload in (
        ("GET", "", None),
        ("PUT", "", {"title": "Подмена"}),
        ("DELETE", "", None),
        ("POST", "/reserve", None),
        ("DELETE", "/reserve", None),
    ):
        result = await client.request(
            method, path + suffix, json=payload, headers=headers(outsider)
        )
        assert result.status_code == 403
        result = await client.request(
            method, other_path + suffix, json=payload, headers=headers(buyer)
        )
        assert result.status_code == 404

    assert (await client.get(root, headers=headers(outsider))).status_code == 403
    assert (
        await client.post(root, json={"title": "Часы"}, headers=headers(outsider))
    ).status_code == 403
    assert (
        await client.put(path, json={"title": "Подмена"}, headers=headers(buyer))
    ).status_code == 403
    assert (await client.delete(path, headers=headers(buyer))).status_code == 403
    invalid = await client.put(
        path,
        json={"title": "Часы", "reserved_by_user_id": str(buyer.id)},
        headers=headers(owner),
    )
    assert invalid.status_code == 422
    invalid = await client.put(
        path,
        json={"title": "Часы", "url": "javascript:alert(1)"},
        headers=headers(owner),
    )
    assert invalid.status_code == 422


@pytest_asyncio.fixture(loop_scope="session")
async def shopping_sockets(household):
    family, second, _, buyer, _, outsider = household
    member_socket = AsyncMock(spec=WebSocket)
    outsider_socket = AsyncMock(spec=WebSocket)
    await ws_manager.connect_family(family.id, member_socket, user_id=buyer.id)
    await ws_manager.connect_family(second.id, outsider_socket, user_id=outsider.id)
    try:
        yield member_socket, outsider_socket
    finally:
        ws_manager.disconnect_family(family.id, member_socket)
        ws_manager.disconnect_family(second.id, outsider_socket)


async def test_shared_shopping_crud_purchase_and_family_events(
    client, household, shopping_sockets
):
    family, second, owner, buyer, other, outsider = household
    member_socket, outsider_socket = shopping_sockets
    root = f"/families/{family.id}/shopping-lists"
    created = await client.post(
        root, json={"title": "Новогодний стол"}, headers=headers(owner)
    )
    assert created.status_code == 201
    list_id = created.json()["id"]
    path = f"{root}/{list_id}"
    items = f"{path}/items"
    assert (
        await client.patch(
            path, json={"title": "Праздничный стол"}, headers=headers(buyer)
        )
    ).status_code == 200
    visible = await client.get(root, headers=headers(other))
    assert visible.json() == [{"id": list_id, "title": "Праздничный стол"}]
    assert (await client.get(path, headers=headers(other))).json() == visible.json()[0]
    added = await client.post(
        items, json={"title": "Мандарины"}, headers=headers(buyer)
    )
    assert added.status_code == 201
    assert added.json()["version"] == 1
    assert added.json()["added_by_user_id"] == str(buyer.id)
    item_id = added.json()["id"]
    item = f"{items}/{item_id}"
    assert (
        await client.patch(item, json={"title": "Апельсины"}, headers=headers(other))
    ).status_code == 200

    checked = await client.put(
        f"{item}/purchase", json={"is_purchased": True}, headers=headers(owner)
    )
    assert checked.json()["version"] == 3
    assert checked.status_code == 200
    assert checked.json()["is_purchased"] is True
    assert checked.json()["purchased_by_user_id"] == str(owner.id)
    repeated = await client.put(
        f"{item}/purchase", json={"is_purchased": True}, headers=headers(other)
    )
    assert repeated.json()["version"] == 3
    assert repeated.json()["purchased_by_user_id"] == str(owner.id)
    visible = await client.get(items, headers=headers(buyer))
    assert visible.json() == [checked.json()]

    assert (await client.get(root, headers=headers(outsider))).status_code == 403
    for method, suffix, payload in (
        ("GET", "", None),
        ("PATCH", "", {"title": "Подмена"}),
        ("DELETE", "", None),
        ("GET", "/items", None),
        ("POST", "/items", {"title": "Подмена"}),
        ("PATCH", f"/items/{item_id}", {"title": "Подмена"}),
        ("PUT", f"/items/{item_id}/purchase", {"is_purchased": False}),
        ("DELETE", f"/items/{item_id}", None),
    ):
        result = await client.request(
            method, path + suffix, json=payload, headers=headers(outsider)
        )
        assert result.status_code == 403
        other_path = f"/families/{second.id}/shopping-lists/{list_id}"
        result = await client.request(
            method, other_path + suffix, json=payload, headers=headers(buyer)
        )
        assert result.status_code == 404
    wrong_list = f"{root}/{uuid4()}/items/{item_id}/purchase"
    result = await client.put(
        wrong_list, json={"is_purchased": False}, headers=headers(buyer)
    )
    assert result.status_code == 404

    unchecked = await client.put(
        f"{item}/purchase", json={"is_purchased": False}, headers=headers(buyer)
    )
    assert unchecked.json()["version"] == 4
    assert unchecked.status_code == 200
    assert unchecked.json()["is_purchased"] is False
    assert unchecked.json()["purchased_by_user_id"] is None
    assert (await client.delete(item, headers=headers(buyer))).status_code == 204
    assert (await client.get(items, headers=headers(owner))).json() == []
    assert (
        await client.post(items, json={"title": "Чай"}, headers=headers(owner))
    ).status_code == 201
    assert (await client.delete(path, headers=headers(other))).status_code == 204
    assert (await client.get(items, headers=headers(owner))).status_code == 404
    events = [
        json.loads(call.args[0]) for call in member_socket.send_text.await_args_list
    ]
    assert events == [{"type": "shopping_lists_changed"}] * 9
    outsider_socket.send_text.assert_not_awaited()
