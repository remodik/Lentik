"""Инварианты ключей, общие для диска и S3."""

import pytest

from app.core.storage import LocalStorage, S3Storage

pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize("key", [
    "", "/file", "dir/", "dir//file", "./file", "dir/./file", "dir/../file",
    "dir\\file", "C:/file", "file\x00", "file\n", "a/%2e%2e/b",
])
async def test_invalid_key_rejected_before_io(key):
    for storage in (LocalStorage(), S3Storage()):
        with pytest.raises(ValueError):
            await storage.save(key, b"data")


@pytest.mark.parametrize("key", [
    "avatars/123.jpg", "family-id/123.png", "family-id/123.pdf",
    "chat_files/chat-id/123.txt", "chat_files/chat-id/voice_123.webm",
])
async def test_local_upload_preserves_key(tmp_path, monkeypatch, key):
    monkeypatch.setattr("app.core.storage.get_upload_root", lambda: tmp_path)
    await LocalStorage().save(key, b"data")
    assert (tmp_path / key).read_bytes() == b"data"


async def test_local_upload_rejects_symlink_outside_root(tmp_path, monkeypatch):
    root = tmp_path / "uploads"
    root.mkdir()
    (root / "avatars").symlink_to(tmp_path, target_is_directory=True)
    monkeypatch.setattr("app.core.storage.get_upload_root", lambda: root)
    with pytest.raises(ValueError):
        await LocalStorage().save("avatars/123.jpg", b"data")
    assert not (tmp_path / "123.jpg").exists()
