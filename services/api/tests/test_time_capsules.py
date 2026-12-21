from __future__ import annotations

import base64
import io
import uuid
import wave
from datetime import datetime, timedelta, timezone

import pytest

from app.core.config import settings
from app.core.storage import storage
from app.models.time_capsule import TimeCapsule, TimeCapsuleEntry

from .conftest import add_member, auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")

PHOTO = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8"
    "/x8AAwMCAO+jR1sAAAAASUVORK5CYII="
)
SECRET = "Это письмо откроется в будущем."


def _wav():
    data = io.BytesIO()
    with wave.open(data, "wb") as audio:
        audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        audio.writeframes(b"\x00\x00" * 800)
    return data.getvalue()


async def _create_capsule(client, base_url, owner_headers):
    response = await client.post(
        base_url,
        headers=owner_headers,
        json={
            "title": "Послание в будущее",
            "unlock_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
        },
    )
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def test_capsule_contents_and_files_are_sealed_for_everyone(client, db, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path))
    owner = await make_user(db, "capsule_owner")
    author = await make_user(db, "capsule_author")
    outsider = await make_user(db, "capsule_outsider")
    family = await make_family(db, owner)
    await add_member(db, family.id, author)
    owner_headers, author_headers, outsider_headers = [
        auth(token_for(user)) for user in (owner, author, outsider)
    ]
    base_url = f"/families/{family.id}/capsules"
    capsule_id = await _create_capsule(client, base_url, owner_headers)
    capsule_url = f"{base_url}/{capsule_id}"
    voice = _wav()
    created = await client.post(
        f"{capsule_url}/entries",
        headers=author_headers,
        data={"text": SECRET},
        files=[
            ("files", ("photo.png", PHOTO, "image/png")),
            ("files", ("voice.wav", voice, "application/octet-stream")),
        ],
    )
    assert created.status_code == 201, created.text
    assert created.json().keys() == {"id"}
    entry_id = uuid.UUID(created.json()["id"])
    entry = await db.get(TimeCapsuleEntry, entry_id)
    urls = [item["url"] for item in entry.attachments]

    for headers in (owner_headers, author_headers):
        listed = await client.get(base_url, headers=headers)
        detail = await client.get(capsule_url, headers=headers)
        assert listed.status_code == detail.status_code == 200
        assert listed.json()[0]["opened"] is False
        assert detail.json()["entries"] == []
        assert detail.json()["your_entries"] == (1 if headers == author_headers else 0)
        for response in (listed, detail):
            assert all(value not in response.text for value in (SECRET, *urls, "voice.wav", "photo.png"))
        for url in urls:
            assert (await client.get(url, headers=headers)).status_code == 403
    assert (await client.get(capsule_url, headers=author_headers)).json()["your_sealed_entries"][0]["id"] == str(entry_id)

    capsule = await db.get(TimeCapsule, capsule_id)
    capsule.unlock_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    await db.commit()
    assert capsule.opened is False

    for headers in (owner_headers, author_headers):
        preview = await client.get(f"{capsule_url}?include_entries=false", headers=headers)
        assert preview.json()["opened"] is True
        assert preview.json()["entries"] == []
        detail = await client.get(capsule_url, headers=headers)
        assert detail.json()["opened"] is True
        opened_entry, = detail.json()["entries"]
        assert opened_entry["text"] == SECRET
        assert [item["kind"] for item in opened_entry["attachments"]] == ["image", "voice"]
        assert [item["url"] for item in opened_entry["attachments"]] == urls
        for url, contents, content_type in zip(urls, (PHOTO, voice), ("image/png", "audio/wav"), strict=True):
            download = await client.get(url, headers=headers)
            assert download.status_code == 200
            assert download.content == contents
            assert download.headers["content-type"] == content_type
            assert "no-store" in download.headers["cache-control"]

    assert (await client.get(capsule_url, headers=outsider_headers)).status_code == 403
    assert (await client.get(urls[0], headers=outsider_headers)).status_code == 403

    other_id = await _create_capsule(client, base_url, owner_headers)
    other_capsule = await db.get(TimeCapsule, other_id)
    other_capsule.unlock_at = capsule.unlock_at
    await db.commit()
    assert (await client.get(urls[0].replace(str(capsule_id), str(other_id)), headers=owner_headers)).status_code == 404


async def test_cleanup_failure_preserves_attachment_error(client, db, tmp_path, monkeypatch, caplog):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path))
    owner = await make_user(db, "capsule_cleanup")
    family = await make_family(db, owner)
    headers = auth(token_for(owner))
    base_url = f"/families/{family.id}/capsules"
    capsule_id = await _create_capsule(client, base_url, headers)
    attempted = []
    delete_by_url = storage.delete_by_url

    async def fail_first_delete(url):
        attempted.append(url)
        if len(attempted) == 1:
            raise OSError("Ошибка удаления")
        await delete_by_url(url)

    monkeypatch.setattr(storage, "delete_by_url", fail_first_delete)
    response = await client.post(
        f"{base_url}/{capsule_id}/entries",
        headers=headers,
        files=[
            ("files", ("first.png", PHOTO, "image/png")),
            ("files", ("second.png", PHOTO, "image/png")),
            ("files", ("invalid.exe", b"invalid", "application/octet-stream")),
        ],
    )

    assert response.status_code == 415
    assert ".exe" in response.json()["detail"]
    assert len(set(attempted)) == 2
    assert "Не удалось удалить вложение" in caplog.text
