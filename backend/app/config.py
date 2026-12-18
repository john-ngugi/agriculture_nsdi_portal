"""Settings, read from backend/.env (see .env.example) or environment variables."""
from functools import lru_cache
from pathlib import Path

from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    database_url: str
    demo_mode: bool = False
    cookie_secure: bool = False
    session_hours: int = 8
    # Uploaded files. In production a NAS share mounted here (see deploy/UBUNTU.md).
    storage_dir: Path = BACKEND_DIR / "storage"
    # When set, files are only written while STORAGE_DIR holds the marker file with this value
    # (python manage.py init-storage), so an unmounted or wrong folder is never written to.
    storage_id: str | None = None
    # Rebuildable files (map previews, temporary ZIPs): fast local disk, not the NAS
    cache_dir: Path = BACKEND_DIR / "cache"
    # Seconds to wait for the storage check; a dead NFS server must not hang requests
    storage_timeout: float = 3.0
    max_upload_mb: int = 5120
    delivery_days: int = 30
    # The address people open the portal at; links in emails point here. Never taken from the request.
    public_url: str = "http://localhost:5173"
    # Outgoing email (password reset). Without SMTP_HOST messages are only written to the log.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_security: Literal["starttls", "ssl", "none"] = "starttls"  # ssl: port 465; none: trusted local relay only
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_timeout: float = 20.0
    mail_from: str = "Agric CoP <no-reply@localhost>"
    password_reset_minutes: int = 60


@lru_cache
def get_settings() -> Settings:
    return Settings()
