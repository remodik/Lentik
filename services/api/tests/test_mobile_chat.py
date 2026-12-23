"""Совместимость мобильного диктофона с браузером и история с аватарами."""

import pytest
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.models.chat import Chat
from app.models.message import Message
from app.routers.chats import _msg_to_dict

from .conftest import auth, make_family, make_user, token_for

pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest.mark.parametrize(("mime", "payload", "ext"), [
    ("audio/mp4", b"\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00", ".m4a"),
    ("audio/ogg", b"OggS\x00\x00", ".ogg"),
    ("audio/webm;codecs=opus", b"\x1aE\xdf\xa3\x01", ".webm"),
])
async def test_chat_voice_formats_and_avatar(db, client, mime, payload, ext):
    user = await make_user(db, "voice_test")
    user.avatar_url = "/static/uploads/avatars/member.jpg"
    family = await make_family(db, user)
    chat = Chat(family_id=family.id, name="Разговор")
    db.add(chat)
    await db.flush()
    headers = auth(token_for(user))
    path = f"/families/{family.id}/chats/{chat.id}/messages"
    invalid = await client.post(path + "/voice", headers=headers, files={"file": ("sample", b"invalid", mime)})
    assert invalid.status_code == 415
    sent = await client.post(path + "/voice", headers=headers, files={"file": ("sample", payload, mime)})
    assert sent.status_code == 201, sent.text
    data = sent.json()
    assert data["author_avatar_url"] == user.avatar_url
    attachment = data["attachments"][0]
    assert attachment["url"].endswith(ext)
    assert attachment["content_type"] == mime.split(";")[0]
    assert (await client.get(attachment["url"], headers=headers)).content == payload
    history = (await client.get(path, headers=headers)).json()
    assert history[0]["author_avatar_url"] == user.avatar_url
    message = await db.scalar(select(Message).where(Message.chat_id == chat.id).options(
        selectinload(Message.author), selectinload(Message.reactions), selectinload(Message.reads)
    ))
    assert _msg_to_dict(message)["author_avatar_url"] == user.avatar_url


async def test_reply_keeps_original_for_voice_and_file(db, client):
    user = await make_user(db, "reply_user")
    family = await make_family(db, user)
    first = Chat(family_id=family.id, name="Дома")
    second = Chat(family_id=family.id, name="Поездки")
    db.add_all([first, second])
    await db.flush()
    headers = auth(token_for(user))
    path = f"/families/{family.id}/chats/{first.id}/messages"
    original = await client.post(path, headers=headers, json={"text": "Кто будет?"})
    reply = {"reply_to_id": original.json()["id"]}
    for kind, field, content in (
        ("voice", "file", ("reply.m4a", b"\x00\x00\x00\x18ftypM4A ", "audio/mp4")),
        ("attachments", "files", ("list.txt", b"tea", "text/plain")),
    ):
        result = await client.post(f"{path}/{kind}", headers=headers, data=reply, files={field: content})
        assert result.status_code == 201, result.text
        assert result.json()["reply_to_id"] == reply["reply_to_id"]

    other = f"/families/{family.id}/chats/{second.id}/messages"
    response = await client.post(other, headers=headers, json={"text": "Ответ", **reply})
    assert response.status_code == 404
