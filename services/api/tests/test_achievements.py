from datetime import UTC, date, datetime, timedelta

import pytest
from app.models.chat import Chat
from app.models.family_tree import FamilyTreePerson
from app.models.gallery_item import GalleryItem, MediaType
from app.models.message import Message
from app.models.note import Note
from app.models.user_achievement import UserAchievement
from sqlalchemy import select

from .conftest import add_member, auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_backfills_family_badges_and_keeps_progress_scoped(db, client):
    owner = await make_user(db, "achievement_owner")
    member = await make_user(db, "achievement_member")
    outsider = await make_user(db, "achievement_outsider")
    family = await make_family(db, owner)
    other_family = await make_family(db, outsider)
    await add_member(db, family.id, member)
    member.birthday = date(1990, 5, 1)

    chat = Chat(family_id=family.id, name="Семейный")
    other_chat = Chat(family_id=other_family.id, name="Другой")
    db.add_all([chat, other_chat])
    await db.flush()
    db.add_all(
        [
            Message(chat_id=chat.id, author_id=owner.id, text="Привет"),
            Message(chat_id=other_chat.id, author_id=owner.id, text="Снаружи"),
            Note(
                family_id=family.id,
                author_id=member.id,
                title="Личная",
                is_personal=True,
            ),
            GalleryItem(
                family_id=family.id,
                uploaded_by=owner.id,
                media_type=MediaType.IMAGE,
                url="/uploads/image.jpg",
            ),
            GalleryItem(
                family_id=family.id,
                uploaded_by=owner.id,
                media_type=MediaType.VIDEO,
                url="/uploads/video.mp4",
            ),
            FamilyTreePerson(
                family_id=family.id, user_id=owner.id, display_name="Старый узел"
            ),
        ]
    )
    await db.commit()

    endpoint = f"/families/{family.id}/achievements"
    assert (
        await client.get(endpoint, headers=auth(token_for(outsider)))
    ).status_code == 403
    response = await client.get(endpoint, headers=auth(token_for(owner)))
    assert response.status_code == 200
    result = response.json()
    catalog = {item["id"]: item for item in result["catalog"]}
    assert len(catalog) == 12
    assert catalog["first_word"]["unlocked_at"]
    assert catalog["life_of_the_party"]["current"] == 1
    assert catalog["life_of_the_party"]["target"] == 100
    assert catalog["photographer"]["current"] == 1
    assert catalog["chronicler"]["current"] == 0
    assert [row["user_id"] for row in result["leaderboard"]] == [
        str(owner.id),
        str(member.id),
    ]
    assert [
        badge["achievement_id"] for badge in result["leaderboard"][1]["badges"]
    ] == ["birthday"]

    repeated = await client.get(endpoint, headers=auth(token_for(owner)))
    assert repeated.json() == result
    assert len((await db.scalars(select(UserAchievement))).all()) == 3


async def test_event_earns_milestone_before_family_page_is_opened(db, client):
    owner = await make_user(db, "achievement_writer")
    family = await make_family(db, owner)
    chat = Chat(family_id=family.id, name="Семейный")
    db.add(chat)
    await db.flush()
    db.add_all(
        [Message(chat_id=chat.id, author_id=owner.id, text="Привет") for _ in range(99)]
    )
    await db.commit()

    headers = auth(token_for(owner))
    endpoint = f"/families/{family.id}/chats/{chat.id}/messages"
    response = await client.post(
        endpoint, headers=headers, json={"text": "Сотое сообщение"}
    )
    assert response.status_code == 201, response.text
    awards = set(await db.scalars(select(UserAchievement.achievement_id)))
    assert awards == {"first_word", "life_of_the_party"}

    delete = await client.delete(f"{endpoint}/{response.json()['id']}", headers=headers)
    assert delete.status_code == 204
    result = (
        await client.get(f"/families/{family.id}/achievements", headers=headers)
    ).json()
    award = next(
        item for item in result["catalog"] if item["id"] == "life_of_the_party"
    )
    assert award["unlocked_at"]
    assert award["current"] == award["target"] == 100


async def test_tree_awards_creator_and_profile_awards_every_family(db, client):
    owner = await make_user(db, "achievement_historian")
    member = await make_user(db, "achievement_relative")
    family = await make_family(db, owner)
    other_family = await make_family(db, owner)
    await add_member(db, family.id, member)

    headers = auth(token_for(owner))
    for number, linked_id in enumerate((str(member.id), None, None), start=1):
        response = await client.post(
            f"/families/{family.id}/tree/persons",
            headers=headers,
            json={"display_name": f"Узел {number}", "user_id": linked_id},
        )
        assert response.status_code == 201, response.text

    award = await db.scalar(select(UserAchievement))
    assert award is not None
    assert (award.user_id, award.achievement_id) == (owner.id, "chronicler")

    response = await client.patch(
        "/me", headers=headers, json={"birthday": "1994-09-10"}
    )
    assert response.status_code == 200, response.text
    earned_in = set(
        await db.scalars(
            select(UserAchievement.family_id).where(
                UserAchievement.user_id == owner.id,
                UserAchievement.achievement_id == "birthday",
            )
        )
    )
    assert earned_in == {family.id, other_family.id}


async def test_recent_badges_are_limited_sorted_and_family_scoped(db, client):
    owner = await make_user(db, "badge_viewer")
    member = await make_user(db, "badge_recipient")
    outsider = await make_user(db, "badge_outsider")
    family = await make_family(db, owner)
    other_family = await make_family(db, outsider)
    await add_member(db, family.id, member)
    await add_member(db, other_family.id, member)

    base = datetime(2026, 1, 1, tzinfo=UTC)
    for day, achievement_id in enumerate(
        ("first_word", "first_photo", "planner", "birthday")
    ):
        db.add(
            UserAchievement(
                family_id=family.id,
                user_id=member.id,
                achievement_id=achievement_id,
                unlocked_at=base + timedelta(days=day),
            )
        )
    db.add(
        UserAchievement(
            family_id=other_family.id,
            user_id=member.id,
            achievement_id="photographer",
            unlocked_at=base + timedelta(days=5),
        )
    )
    await db.commit()

    endpoint = f"/families/{family.id}/achievements/members"
    response = await client.get(
        f"{endpoint}/{member.id}/recent", headers=auth(token_for(owner))
    )
    assert response.status_code == 200
    badges = response.json()
    assert [badge["achievement_id"] for badge in badges] == [
        "birthday",
        "planner",
        "first_photo",
    ]
    assert badges[0]["name"] == "Именинник"
    assert badges[0]["icon"] == "🎂"

    response = await client.get(
        f"{endpoint}/{owner.id}/recent", headers=auth(token_for(owner))
    )
    assert response.status_code == 200
    assert response.json() == []
    response = await client.get(
        f"{endpoint}/{member.id}/recent", headers=auth(token_for(outsider))
    )
    assert response.status_code == 403
