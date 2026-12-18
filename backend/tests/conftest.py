"""
Runs against a throw-away database next to the development one, with its own storage folder.
    .venv\\Scripts\\python.exe backend\\manage.py start-db
    .venv\\Scripts\\python.exe -m pytest backend
"""
import os
import sys
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import Settings, get_settings  # noqa: E402
from app.db import Base, get_engine  # noqa: E402

TEST_DB = "agric_cop_test"


@pytest.fixture(scope="session", autouse=True)
def database(tmp_path_factory):
    url = make_url(Settings().database_url)
    admin = create_engine(url, isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        c.execute(text(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)"))
        c.execute(text(f"CREATE DATABASE {TEST_DB}"))
    os.environ["DATABASE_URL"] = url.set(database=TEST_DB).render_as_string(hide_password=False)
    os.environ["DEMO_MODE"] = "true"
    os.environ["STORAGE_DIR"] = str(tmp_path_factory.mktemp("storage"))
    os.environ["CACHE_DIR"] = str(tmp_path_factory.mktemp("cache"))
    os.environ.pop("STORAGE_ID", None)
    os.environ.pop("SMTP_HOST", None)
    get_settings.cache_clear()
    get_engine.cache_clear()
    assert get_engine().url.database == TEST_DB
    from app.seed import create_schema

    create_schema(get_engine())
    yield
    get_engine().dispose()
    with admin.connect() as c:
        c.execute(text(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)"))
    admin.dispose()


@pytest.fixture(autouse=True)
def fresh_data(database):
    from app import status, storage
    from app.routes_accounts import reset_throttle
    from app.security import throttle
    from app.seed import seed_demo

    throttle._failures.clear()
    reset_throttle._failures.clear()
    storage.forget_check()
    status.forget()
    with Session(get_engine()) as db:
        tables = ", ".join(t.name for t in Base.metadata.sorted_tables)
        db.execute(text(f"TRUNCATE {tables} CASCADE"))
        db.commit()
        seed_demo(db)


@pytest.fixture
def client():
    """client() is anonymous; client("viewer") is signed in as that demo account"""
    from fastapi.testclient import TestClient

    from app.main import app
    from app.seed import load

    passwords = {u["email"].split("@")[0]: (u["email"], u["password"]) for u in load("users.json")}

    def make(who: str | None = None) -> TestClient:
        c = TestClient(app)
        if who:
            email, password = passwords[who]
            assert c.post("/api/auth/login", json={"email": email, "password": password}).status_code == 200
        return c

    return make
