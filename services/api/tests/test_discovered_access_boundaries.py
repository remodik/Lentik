"""Регрессии для найденных границ доступа к напоминаниям и капсулам."""

from datetime import datetime, timedelta, timezone

import pytest

from app.core.config import settings
from app.core.storage import storage
from app.models.reminder import Reminder, RepeatRule
from app.models.time_capsule import TimeCapsule, TimeCapsuleEntry

from .conftest import add_member, auth, make_family, make_user, token_for


pytestmark = pytest.mark.asyncio(loop_scope="session")


async def test_member_cannot_toggle_another_users_shared_reminder(db, client):
    owner = await make_user(db, "reminder_toggle_owner")
    member = await make_user(db, "reminder_toggle_member")
    family = await make_family(db, owner)
    await add_member(db, family.id, member)

    reminder = Reminder(
        family_id=family.id,
        author_id=owner.id,
        title="Чужое общее напоминание",
        remind_at=datetime.now(timezone.utc) + timedelta(hours=1),
        is_personal=False,
        repeat_rule=RepeatRule.NONE,
        is_done=False,
        reminder_sent_at=None,
    )
    db.add(reminder)
    await db.flush()

    response = await client.post(
        f"/reminders/{reminder.id}/toggle-done",
        headers=auth(token_for(member)),
    )

    assert response.status_code == 403, response.text
    await db.refresh(reminder)
    assert reminder.is_done is False

    response = await client.post(
        f"/reminders/{reminder.id}/toggle-done",
        headers=auth(token_for(owner)),
    )
    assert response.status_code == 200, response.text
    await db.refresh(reminder)
    assert reminder.is_done is True


async def test_legacy_capsule_attachment_is_sealed_for_author_and_member(
    db, client, monkeypatch, tmp_path
):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path))
    owner = await make_user(db, "capsule_attachment_owner")
    member = await make_user(db, "capsule_attachment_member")
    family = await make_family(db, owner)
    await add_member(db, family.id, member)

    filename = "sealed-capsule-file.jpg"
    attachment_url = f"/static/uploads/{family.id}/{filename}"
    capsule = TimeCapsule(
        family_id=family.id,
        created_by=owner.id,
        title="Запечатанная капсула",
        unlock_at=datetime.now(timezone.utc) + timedelta(days=1),
    )
    db.add(capsule)
    await db.flush()
    db.add(
        TimeCapsuleEntry(
            capsule_id=capsule.id,
            author_id=owner.id,
            text="Секрет до открытия",
            attachments=[
                {
                    "kind": "image",
                    "url": attachment_url,
                    "file_name": filename,
                    "file_size": 6,
                    "content_type": "image/jpeg",
                }
            ],
        )
    )
    await db.flush()

    await storage.save(f"{family.id}/{filename}", b"secret", "image/jpeg")
    for user in (owner, member):
        response = await client.get(attachment_url, headers=auth(token_for(user)))
        assert response.status_code == 403, response.text

    capsule.unlock_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await db.flush()
    for user in (owner, member):
        opened = await client.get(attachment_url, headers=auth(token_for(user)))
        assert opened.status_code == 200 and opened.content == b"secret"
        assert "no-store" in opened.headers["cache-control"]
