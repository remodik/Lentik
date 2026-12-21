import pytest
from sqlalchemy import select

from app.models.push_subscription import PushSubscription
from .conftest import auth, make_user, token_for


@pytest.mark.asyncio(loop_scope="session")
async def test_expo_subscription_moves_between_users_and_only_owner_can_remove(client, db):
    first = await make_user(db, "push-first")
    second = await make_user(db, "push-second")
    first_auth = auth(token_for(first))
    second_auth = auth(token_for(second))
    payload = {"expo_push_token": "ExponentPushToken[test-device_1]"}
    subscribe = "/me/push/expo/subscribe"
    unsubscribe = "/me/push/expo/unsubscribe"

    assert (await client.post(subscribe, json=payload)).status_code == 401
    invalid = await client.post(
        subscribe, json={"expo_push_token": "invalid"}, headers=first_auth
    )
    assert invalid.status_code == 422

    for headers in (first_auth, first_auth, second_auth):
        assert (await client.post(subscribe, json=payload, headers=headers)).status_code == 204

    assert (await client.post(unsubscribe, json=payload, headers=first_auth)).status_code == 204
    query = select(PushSubscription).where(PushSubscription.expo_push_token == payload["expo_push_token"])
    subscription = (await db.scalars(query)).one()
    assert subscription.user_id == second.id
    assert subscription.endpoint is None

    assert (await client.post(unsubscribe, json=payload, headers=second_auth)).status_code == 204
    assert (await db.scalars(query)).one_or_none() is None
