import logging

import httpx
import pytest
from fastapi import HTTPException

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
            response = await client.get("/unexpected-error")
            handled_response = await client.get("/handled-error")

    assert response.status_code == 500
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"detail": "Внутренняя ошибка сервера"}
    assert "Traceback" in caplog.text
    assert "RuntimeError: Внутренние данные тестовой ошибки" in caplog.text
    assert handled_response.status_code == 404
    assert handled_response.json() == {"detail": "Запись не найдена"}
