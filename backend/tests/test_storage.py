"""File storage on a NAS share: nothing is written unless the share is there, ours and answering."""
import threading
import time

import pytest

import manage
from app import storage
from app.config import get_settings
from test_api import GEOJSON, PUBLISHED, record, tiff, upload

ID = "test-installation"


@pytest.fixture
def share(monkeypatch):
    """STORAGE_DIR behaves as the production NAS share: STORAGE_ID set, marker written."""
    monkeypatch.setattr(get_settings(), "storage_id", ID)
    (storage.root() / storage.MARKER).write_text(ID)
    storage.forget_check()
    yield storage.root()
    (storage.root() / storage.MARKER).unlink(missing_ok=True)
    storage.forget_check()


def stored_files():
    return sorted(p.relative_to(storage.root()).as_posix() for p in storage.root().rglob("*") if p.is_file())


def test_health(client):
    r = client().get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok", "database": True, "storage": True}


def test_upload_works_on_the_share(client, share):
    assert upload(client("provider"), record()).status_code == 201
    assert client().get("/api/health").status_code == 200


def test_missing_share_refuses_uploads_but_keeps_the_catalogue(client, share):
    (share / storage.MARKER).unlink()  # what an unmounted share looks like: an empty local folder
    storage.forget_check()
    before = stored_files()
    r = upload(client("provider"), record())
    assert r.status_code == 503 and "unavailable" in r.json()["detail"]
    assert stored_files() == before  # nothing written to the wrong disk
    health = client().get("/api/health")
    assert health.status_code == 503 and health.json()["storage"] is False and health.json()["database"] is True
    assert client().get("/api/datasets").status_code == 200  # browsing needs only the database
    assert client().get(f"/api/datasets/{PUBLISHED}").status_code == 200


def test_another_installations_share_is_refused(client, share):
    (share / storage.MARKER).write_text("someone-else")
    storage.forget_check()
    assert upload(client("provider"), record()).status_code == 503


def test_unanswering_share_fails_fast(client, share, monkeypatch):
    monkeypatch.setattr(get_settings(), "storage_timeout", 0.5)
    nas_back = threading.Event()
    calls = []
    monkeypatch.setattr(storage, "_probe", lambda: calls.append(1) or nas_back.wait(10))  # a dead NFS server blocks file calls
    storage.forget_check()
    try:
        started = time.monotonic()
        assert upload(client("provider"), record()).status_code == 503
        assert client().get("/api/health").status_code == 503
        assert time.monotonic() - started < 3
        assert len(calls) == 1  # while one probe is stuck, no more are started
    finally:
        nas_back.set()
        storage._running.join(2)
        storage.forget_check()


def test_share_coming_back_needs_no_restart(client, share):
    (share / storage.MARKER).unlink()
    storage.forget_check()
    assert upload(client("provider"), record()).status_code == 503
    (share / storage.MARKER).write_text(ID)
    storage.forget_check()  # in production: within RECHECK_SECONDS of a failed check
    assert upload(client("provider"), record()).status_code == 201


def test_failed_checks_are_not_reused(share):
    (share / storage.MARKER).unlink()
    storage.forget_check()
    assert storage.check()
    (share / storage.MARKER).write_text(ID)
    assert storage.check() is None  # a failure is checked again straight away


def test_no_partial_files(client, share):
    c = client("provider")
    assert upload(c, record("GeoTIFF"), ("r.tif", b"not a tiff")).status_code == 400
    made = upload(c, record()).json()
    assert [p for p in stored_files() if p.startswith(storage.TMP)] == []  # nothing left half-written
    assert f"datasets/{made['id']}/u_points.geojson" in stored_files()
    assert (share / "datasets" / made["id"] / "u_points.geojson").read_bytes() == GEOJSON


def test_map_previews_stay_off_the_share(client, share):
    c = client("provider")
    rec = record("GeoTIFF", spatialRepresentationType="grid")
    assert upload(c, {**rec, "publication": "draft"}, ("r.tif", tiff())).status_code == 201
    assert c.get(f"/api/datasets/{rec['id']}/map").status_code == 200
    assert (get_settings().cache_dir / "maps" / rec["id"]).is_dir()
    assert not any("map1" in p for p in stored_files())
    assert c.delete(f"/api/datasets/{rec['id']}").status_code == 204
    assert not (get_settings().cache_dir / "maps" / rec["id"]).exists()


def test_deleting_waits_for_the_share(client, share):
    c = client("provider")
    rec = {**record(), "publication": "draft"}
    assert upload(c, rec).status_code == 201
    (share / storage.MARKER).unlink()
    storage.forget_check()
    assert c.delete(f"/api/datasets/{rec['id']}").status_code == 503  # else the record goes and its files stay
    assert c.get(f"/api/datasets/{rec['id']}").status_code == 200


def test_init_storage(monkeypatch, capsys):
    monkeypatch.setattr(get_settings(), "storage_id", None)
    with pytest.raises(SystemExit, match="Set STORAGE_ID"):
        manage.init_storage()
    monkeypatch.setattr(get_settings(), "storage_id", ID)
    marker = storage.root() / storage.MARKER
    marker.unlink(missing_ok=True)
    try:
        manage.init_storage()
        assert marker.read_text().strip() == ID and "Write test passed" in capsys.readouterr().out
        manage.init_storage()  # running it again is harmless
        monkeypatch.setattr(get_settings(), "storage_id", "other")
        with pytest.raises(SystemExit, match="already belongs"):
            manage.init_storage()
    finally:
        marker.unlink(missing_ok=True)
        storage.forget_check()


def test_init_storage_on_a_share_it_cannot_write(monkeypatch):
    monkeypatch.setattr(get_settings(), "storage_id", ID)
    (storage.root() / storage.MARKER).unlink(missing_ok=True)

    def refuse(*_, **__):
        raise PermissionError(13, "Permission denied")

    monkeypatch.setattr(type(storage.root()), "write_text", refuse)
    with pytest.raises(SystemExit, match="can't write to .*NAS_UID"):
        manage.init_storage()


def test_check_storage(client, share, capsys):
    made = upload(client("provider"), record()).json()
    with pytest.raises(SystemExit) as done:
        manage.check_storage()
    assert done.value.code == 0
    victim = f"datasets/{made['id']}/u_points.geojson"
    (share / victim).unlink()
    with pytest.raises(SystemExit) as done:
        manage.check_storage()
    assert done.value.code == 1 and f"Missing: {victim}" in capsys.readouterr().out
