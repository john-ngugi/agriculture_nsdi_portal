"""Settings, read from backend/.env (see .env.example) or environment variables."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    database_url: str
    demo_mode: bool = False
    cookie_secure: bool = False
    session_hours: int = 8
    storage_dir: Path = BACKEND_DIR / "storage"
    max_upload_mb: int = 5120
    delivery_days: int = 30


@lru_cache
def get_settings() -> Settings:
    return Settings()
