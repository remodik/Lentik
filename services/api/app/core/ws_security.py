"""Проверка Origin и учётных данных для чатов и семейного WebSocket.

В браузере cookie с SameSite=None может быть отправлена и с чужого сайта.
При наличии Origin принимаем cookie только от разрешённых фронтендов.
React Native на Android выставляет адрес самого API в Origin. Если его нет
в списке фронтендов, для этого адреса принимаем только одноразовый билет.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from starlette.websockets import WebSocket

from app.core.config import settings
from app.core.jwt import COOKIE_NAME, decode_access_token
from app.core.ws_tickets import ws_ticket_store


def is_allowed_ws_origin(websocket: WebSocket) -> bool:
    origin = websocket.headers.get("origin")
    return origin is None or origin in settings.cors_origins


async def authenticate_websocket(websocket: WebSocket) -> tuple[UUID, datetime | None] | None:
    ticket = websocket.query_params.get("ticket")
    if is_allowed_ws_origin(websocket):
        token = websocket.cookies.get(COOKIE_NAME)
        decoded = decode_access_token(token) if token else None
        if decoded:
            return decoded
    else:
        # Сверяем адрес целиком, включая порт. При ошибке билета к cookie не возвращаемся.
        host = websocket.headers.get("host")
        # Render завершает TLS на прокси. До Uvicorn соединение может идти по ws.
        secure = websocket.scope["scheme"] == "wss" or host == settings.render_external_hostname
        scheme = "https" if secure else "http"
        if not host or not ticket or websocket.headers["origin"] != f"{scheme}://{host}":
            await websocket.close(code=4403)
            return None

    user_id = await ws_ticket_store.consume(ticket) if ticket else None
    if not user_id:
        await websocket.close(code=4001)
        return None
    return user_id, None
