"""ENVIRONMENT=production: no demo features, no API docs by default, no reset links in the log."""
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app import mail
from app.config import Settings, get_settings
from app.db import get_engine
from app.seed import demo_leftovers

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import manage  # noqa: E402


def test_demo_mode_refused_in_production(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("DEMO_MODE", "true")
    with pytest.raises(ValidationError, match="DEMO_MODE=true is refused"):
        Settings()


def test_api_docs_default(monkeypatch):
    monkeypatch.setenv("DEMO_MODE", "false")
    monkeypatch.setenv("ENVIRONMENT", "production")
    assert Settings().api_docs is False
    monkeypatch.setenv("API_DOCS", "true")
    assert Settings().api_docs is True
    monkeypatch.delenv("API_DOCS")
    monkeypatch.setenv("ENVIRONMENT", "development")
    assert Settings().api_docs is True


def test_no_reset_links_in_the_production_log(monkeypatch, caplog):
    monkeypatch.setattr(get_settings(), "environment", "production")
    mail.send("someone@example.org", "Reset", "https://portal/reset-password#secret-token")
    assert "SMTP_HOST is not set" in caplog.text and "secret-token" not in caplog.text


def test_demo_data_is_found():
    with Session(get_engine()) as db:  # the tests run on the demo data
        found = demo_leftovers(db)
    assert any(f.startswith("demo account ") for f in found) and "12 sample datasets" in found


def test_production_refuses_a_demo_database(monkeypatch):
    monkeypatch.setattr(manage, "start_db", lambda: None)
    monkeypatch.setattr(get_settings(), "environment", "production")
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    with pytest.raises(SystemExit, match="Refusing to start in production"):
        manage.setup()
