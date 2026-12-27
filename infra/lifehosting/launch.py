"""Запуск API отдельным процессом из app/projects/lentik."""

import os
import stat
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
os.chdir(root)
os.umask(0o077)
config = (root / ".env").lstat()
if not stat.S_ISREG(config.st_mode) or stat.S_IMODE(config.st_mode) != 0o600:
    raise PermissionError("Требуются права 0600 на .env")

# Не наследуем переменные бота. Конфигурацию Lentik читает Settings из .env.
env = {
    "HOME": str(root),
    "LANG": "C.UTF-8",
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "PYTHONPATH": str(root / "deps"),
    "UPLOAD_DIR": str(root / "uploads"),
    "AUTO_MIGRATE": "false",
    "STRICT_MIGRATIONS": "true",
    "IS_PRODUCTION": "true",
    "SCHEDULER_ENABLED": "false" if (root / "NO_SCHEDULER").exists() else "true",
}
os.execve(
    sys.executable,
    [
        sys.executable,
        "-s",
        "-B",
        "-u",
        "-m",
        "uvicorn",
        "app.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        "8004",
        "--proxy-headers",
        "--forwarded-allow-ips",
        "127.0.0.1",
        "--no-access-log",
    ],
    env,
)
