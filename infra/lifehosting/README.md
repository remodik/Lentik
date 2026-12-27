# Lentik на LifeHosting

Публичный адрес API — https://lentik.remod3.ru. Cloudflare Tunnel ведёт на
`http://127.0.0.1:8004`. В Vercel для production используются
`NEXT_PUBLIC_API_BASE=https://lentik.remod3.ru` и
`NEXT_PUBLIC_WS_BASE=wss://lentik.remod3.ru`. Для изменения адресов нужна
пересборка. После смены домена cookie веб-клиента потребуется новый вход.

В панели активен `start_lentik.py`. Он проверяет контрольные суммы и запускает
`start_projects_275_lentik.py` с `app/run_lentik.py` из ветки бота
`codex/lentik-runner`. Рабочий каталог API — `/home/container/app/projects/lentik`.
В него входят `launch.py`, `app`, `alembic`, `alembic.ini`, `requirements.txt`,
приватный `.env` (0600) и `deps` с зависимостями CPython 3.13 для Linux x86_64.
Сборка зависимостей из services/api:

```sh
uv pip install --target "$DEST/deps" --python-version 3.13 --python-platform x86_64-manylinux_2_28 --only-binary=:all: -r requirements.txt
```

Секреты не помещать в Git. Контейнер работает под общим UID. Данные остаются
в прежних PostgreSQL и S3. Миграции выполняются отдельно через
`alembic upgrade heads`. Запущен один процесс API с планировщиком. Файл
`NO_SCHEDULER` отключает планировщик, `DISABLED` отключает весь проект
после перезапуска. Изменения проверяемых файлов требуют обновления контрольных
сумм загрузчика. Старые файлы в `.archive-before-lentik9` нужны для восстановления
предыдущей структуры. Действующие файлы отката в корне оставлены на месте.

Для отката переключить панель на `start_projects_275.py` и штатно
перезапустить контейнер. Вернуть `SCHEDULER_ENABLED=true` на Render с деплоем.
Переключить production Vercel на старые адреса Render (HTTPS и WSS)
и пересобрать. Для v9 сохранить публичный домен через исправный API
или выпустить обновление с новым адресом. Без общего Redis разные экземпляры
не передают друг другу события WebSocket.
