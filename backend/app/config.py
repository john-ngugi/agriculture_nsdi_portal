"""Settings, read from backend/.env (see .env.example) or environment variables."""
from functools import lru_cache
from pathlib import Path

from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    database_url: str
    # production: demo mode can't be switched on, the interactive API docs are off unless API_DOCS=true,
    # and emails (reset links included) are never written to the log. Docker sets it (deploy/docker-compose.yml).
    environment: Literal["development", "production"] = "development"
    demo_mode: bool = False
    api_docs: bool | None = None  # default: on in development, off in production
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
    # The map servers, for the dashboard's service status (same values as VITE_OGC_BASE_URL / VITE_OGC_API_URL).
    # Empty: shown as "Not configured".
    ogc_base_url: str | None = None
    ogc_api_url: str | None = None

    @property
    def production(self) -> bool:
        return self.environment == "production"

    @model_validator(mode="after")
    def _no_demo_in_production(self) -> "Settings":
        if self.production and self.demo_mode:
            raise ValueError("DEMO_MODE=true is refused when ENVIRONMENT=production: the demo passwords are public.")
        if self.api_docs is None:
            self.api_docs = not self.production
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
