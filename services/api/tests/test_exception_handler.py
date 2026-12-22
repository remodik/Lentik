import logging

import httpx
import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.main import create_app


@pytest.mark.asyncio
async def test_unexpected_error_is_logged_and_returns_sanitized_json(caplog):
    app = create_app()

    @app.get("/unexpected-error")
    async def unexpected_error():
        raise RuntimeError("Внутренние данные тестовой ошибки")

    @app.get("/handled-error")
    async def handled_error():
        raise HTTPException(status_code=404, detail="Запись не найдена")

    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    with caplog.at_level(logging.ERROR, logger="app.main"):
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/unexpected-error?token=private")
            handled_response = await client.get("/handled-error")

    assert response.status_code == 500
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"detail": "Внутренняя ошибка сервера"}
    assert "Необработанная ошибка API (GET /unexpected-error)" in caplog.messages
    assert "Traceback" in caplog.text
    assert "RuntimeError: Внутренние данные тестовой ошибки" in caplog.text
    assert handled_response.status_code == 404
    assert handled_response.json() == {"detail": "Запись не найдена"}


@pytest.mark.asyncio
@pytest.mark.parametrize("origin", ["https://web.example", "https://other.example"])
async def test_unexpected_error_respects_cors_allowlist(monkeypatch, origin):
    monkeypatch.setattr(settings, "cors_origins", ["https://web.example"])
    app = create_app()

    @app.get("/unexpected-error")
    async def unexpected_error():
        raise RuntimeError("Тестовая ошибка")

    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/unexpected-error", headers={"Origin": origin})

    assert response.status_code == 500
    if origin == "https://web.example":
        assert response.headers["access-control-allow-origin"] == origin
        assert response.headers["access-control-allow-credentials"] == "true"
        assert "Origin" in response.headers["vary"]
    else:
        assert "access-control-allow-origin" not in response.headers
        assert "access-control-allow-credentials" not in response.headers
