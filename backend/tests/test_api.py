import io
import json
import uuid
import zipfile

import numpy as np
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds

from app.config import get_settings
from app.seed import load

PUBLISHED = "00000000-0000-4000-8000-000000000001"  # County Boundaries, National Mapping Office
PENDING = "00000000-0000-4000-8000-000000000009"  # Nairobi buildings, County Planning
DRAFT = "00000000-0000-4000-8000-000000000012"
GEOJSON = json.dumps({"type": "FeatureCollection", "features": [
    {"type": "Feature", "properties": {"name": "a"}, "geometry": {"type": "Point", "coordinates": [36.8, -1.3]}}]}).encode()
STRONG = "Str0ng-enough!"


def tiff() -> bytes:
    with MemoryFile() as f:
        with f.open(driver="GTiff", width=4, height=4, count=1, dtype="uint8", crs="EPSG:4326", transform=from_bounds(36, -2, 37, -1, 4, 4)) as d:
            d.write(np.ones((1, 4, 4), dtype="uint8"))
        return f.read()


def record(fmt="GeoJSON", publication="pendingReview", **meta) -> dict:
    rec = next(d for d in load("datasets.json") if d["format"] == "GeoJSON")
    rec_id = str(uuid.uuid4())
    return {**rec, "id": rec_id, "format": fmt, "publication": publication,
            "metadata": {**rec["metadata"], "fileIdentifier": rec_id, "title": "Test upload", **meta}}


def upload(c, rec, *files, headers=None):
    files = files or (("points.geojson", GEOJSON),)
    return c.post("/api/datasets", data={"record": json.dumps(rec)}, files=[("files", f) for f in files], headers=headers)


def titles(c):
    return [n["title"] for n in c.get("/api/notifications").json()]


# ---------- accounts ----------
def test_login_session_and_logout(client):
    c = client()
    assert c.get("/api/auth/me").json() is None
    bad = c.post("/api/auth/login", json={"email": "viewer@datahub.example.ke", "password": "nope"})
    unknown = c.post("/api/auth/login", json={"email": "who@example.ke", "password": "nope"})
    assert bad.status_code == unknown.status_code == 401 and bad.json() == unknown.json()

    c = client("viewer")
    me = c.get("/api/auth/me").json()
    assert me["role"] == "viewer" and "password" not in json.dumps(me).lower()
    token = c.cookies["agric_cop_session"]
    c.post("/api/auth/logout")
    c.cookies.set("agric_cop_session", token)  # a copied cookie stops working too
    assert c.get("/api/auth/me").json() is None


def test_session_cookie_is_http_only(client):
    r = client().post("/api/auth/login", json={"email": "viewer@datahub.example.ke", "password": load("users.json")[3]["password"]})
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie


def test_login_is_throttled(client):
    c = client()
    for _ in range(10):
        c.post("/api/auth/login", json={"email": "viewer@datahub.example.ke", "password": "nope"})
    assert c.post("/api/auth/login", json={"email": "viewer@datahub.example.ke", "password": "nope"}).status_code == 429


def test_register_cannot_choose_a_high_role(client):
    c = client()
    body = {"email": "New@Example.ke", "password": STRONG, "name": "New", "organisation": "Org"}
    assert c.post("/api/auth/register", json={**body, "role": "admin"}).status_code == 422
    assert c.post("/api/auth/register", json={**body, "password": "weak"}).status_code == 400
    assert c.post("/api/auth/register", json=body).json()["role"] == "viewer"
    assert c.post("/api/auth/register", json={**body, "email": "new@example.KE"}).status_code == 409


def test_claiming_an_organisation_gives_no_rights_until_confirmed(client):
    """Anyone can type a custodian's name when registering; that must not expose its requests or drafts."""
    c = client()
    org = "Environmental Monitoring Centre (sample)"
    user = c.post("/api/auth/register", json={
        "email": "x@example.ke", "password": STRONG, "name": "X", "organisation": org, "role": "publisher"}).json()
    c.post("/api/auth/login", json={"email": "x@example.ke", "password": STRONG})
    assert c.get("/api/requests/inbox").json() == []
    admin = client("admin")
    assert client("steward").patch(f"/api/users/{user['id']}", json={"organisationVerified": True}).status_code == 403
    assert admin.patch(f"/api/users/{user['id']}", json={"organisationVerified": True}).status_code == 200
    assert len(c.get("/api/requests/inbox").json()) == 3
    c.put("/api/account/profile", json={"name": "X", "organisation": "Somewhere else"})
    back = c.put("/api/account/profile", json={"name": "X", "organisation": org}).json()
    assert back["organisationVerified"] is False


def test_changing_password_signs_out_other_devices(client):
    a, b = client("viewer"), client("viewer")
    old = load("users.json")[3]["password"]
    assert a.put("/api/account/password", json={"current": "wrong", "next": STRONG}).status_code == 400
    assert a.put("/api/account/password", json={"current": old, "next": STRONG}).status_code == 204
    assert a.get("/api/auth/me").json() and b.get("/api/auth/me").json() is None


def test_cross_site_writes_are_refused(client):
    c = client("admin")
    assert c.post("/api/demo/reset", headers={"Origin": "http://evil.example"}).status_code == 403
    assert c.post("/api/demo/reset", headers={"Origin": "http://testserver"}).status_code == 204


def test_api_keys(client):
    c = client("provider")
    made = c.post("/api/account/keys", json={"name": "k", "scopes": ["catalogue:read"]}).json()
    assert made["secret"] not in c.get("/api/account/keys").text and "hash" not in made["key"]
    headers = {"X-API-Key": made["secret"]}
    anon = client()
    assert anon.get("/api/datasets", headers=headers).status_code == 200
    assert upload(anon, record(), headers=headers).status_code == 403  # no datasets:write
    assert anon.get("/api/account/keys", headers=headers).status_code == 403
    c.delete(f"/api/account/keys/{made['key']['id']}")
    assert anon.get("/api/datasets", headers=headers).status_code == 401
    writer = c.post("/api/account/keys", json={"name": "w", "scopes": ["datasets:write"]}).json()["secret"]
    assert upload(anon, record(), headers={"X-API-Key": writer}).status_code == 201
    assert client("viewer").post("/api/account/keys", json={"name": "w", "scopes": ["datasets:write"]}).status_code == 403


# ---------- datasets ----------
def test_unpublished_records_are_private(client):
    anon = client()
    assert {d["publication"] for d in anon.get("/api/datasets").json()} == {"published"}
    assert anon.get(f"/api/datasets/{DRAFT}").status_code == 404
    assert len(client("steward").get("/api/datasets").json()) == 12


def test_search(client):
    c = client()
    assert [d["metadata"]["title"] for d in c.get("/api/datasets?text=mangrove").json()] == ["Coastal Mangrove Extent"]
    assert c.get("/api/datasets?text=%25%25%25").json() == []
    assert all(d["format"] == "GeoTIFF" for d in c.get("/api/datasets?dataType=raster").json())
    kericho = [d["metadata"]["title"] for d in c.get("/api/datasets?bbox=35.2,-0.5,35.3,-0.4").json()]
    assert "Kericho Coffee Farm Parcels" in kericho and "Coastal Mangrove Extent" not in kericho
    assert c.get("/api/datasets?bbox=1,2").status_code == 400


def test_upload_review_publish(client):
    provider, steward, viewer = client("provider"), client("steward"), client("viewer")
    rec = record()
    made = upload(provider, {**rec, "ownerId": "user-1", "uploadedBy": "Forged"}).json()
    assert made["ownerId"] == "user-3" and made["uploadedBy"] == "Demo Data Provider"
    assert made["metadata"]["transferSize"] == len(GEOJSON)
    assert (get_settings().storage_dir / "datasets" / rec["id"] / "u_points.geojson").read_bytes() == GEOJSON
    assert "Ready for review: Test upload" in titles(steward)

    url = f"/api/datasets/{rec['id']}"
    assert provider.patch(url + "/status", json={"status": "published"}).status_code == 403
    assert viewer.get(url).status_code == 404
    done = steward.patch(url + "/status", json={"status": "published"}).json()
    assert any(d["dateType"] == "publication" for d in done["metadata"]["dates"])
    assert steward.patch(url + "/status", json={"status": "rejected"}).status_code == 409
    assert viewer.get(url).status_code == 200
    assert "New dataset: Test upload" in titles(viewer)
    assert "Your dataset was published: Test upload" in titles(provider) and "New dataset: Test upload" not in titles(provider)

    assert provider.delete(url).status_code == 403  # published: administrators only
    assert client("admin").delete(url).status_code == 204
    assert not (get_settings().storage_dir / "datasets" / rec["id"]).exists()


def test_upload_rules(client):
    provider = client("provider")
    assert upload(client(), record()).status_code == 401
    assert upload(client("viewer"), record()).status_code == 403
    assert upload(provider, record(publication="published")).status_code == 422
    assert upload(provider, {**record(), "id": "../../etc"}).status_code == 422
    assert provider.post("/api/datasets", data={"record": json.dumps(record())}, files={"other": ("a.txt", b"x")}).status_code == 400
    assert upload(provider, record(), ("points.exe", b"MZ")).status_code == 400
    bad = record()
    r = upload(provider, bad, ("points.geojson", b"not json"))
    assert r.status_code == 400 and not (get_settings().storage_dir / "datasets" / bad["id"]).exists()
    assert provider.get(f"/api/datasets/{bad['id']}").status_code == 404
    again = record()
    assert upload(provider, again).status_code == 201
    assert upload(provider, again).status_code == 409
    assert (get_settings().storage_dir / "datasets" / again["id"] / "u_points.geojson").exists()  # the first one is kept


def test_upload_formats(client, tmp_path):
    import fiona

    c = client("provider")
    assert upload(c, record("GeoTIFF", spatialRepresentationType="grid"), ("r.tif", tiff())).status_code == 201
    assert upload(c, record("GeoTIFF"), ("r.tif", b"<VRTDataset/>")).status_code == 400
    schema = {"geometry": "Point", "properties": {"name": "str"}}
    row = {"type": "Feature", "geometry": {"type": "Point", "coordinates": (36.8, -1.3)}, "properties": {"name": "a"}}
    for driver, name in (("GPKG", "p.gpkg"), ("ESRI Shapefile", "p.shp")):
        with fiona.open(tmp_path / name, "w", driver=driver, crs="EPSG:4326", schema=schema) as out:
            out.write(row)
    assert upload(c, record("GPKG"), ("p.gpkg", (tmp_path / "p.gpkg").read_bytes())).status_code == 201
    parts = {e: (f"p.{e}", (tmp_path / f"p.{e}").read_bytes()) for e in ("shp", "shx", "dbf", "prj")}
    assert upload(c, record("Shapefile"), *parts.values()).status_code == 201
    assert upload(c, record("Shapefile"), parts["shp"], parts["dbf"]).status_code == 400
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in parts.values():
            z.writestr(name, data)
    assert upload(c, record("Shapefile"), ("p.zip", buf.getvalue())).status_code == 201
    for fmt in ("CSV", "XLSX"):
        assert upload(c, record(fmt), ("t.csv", b"lat,lon\n-1.3,36.8\n")).status_code == 201


def test_demo_tools(client, monkeypatch):
    admin = client("admin")
    assert client("steward").post("/api/demo/reset").status_code == 403
    assert admin.post("/api/demo/synthetic?n=50").status_code == 204
    assert admin.post("/api/demo/synthetic?n=50").status_code == 204  # replaces, doesn't add up
    assert len(admin.get("/api/datasets").json()) == 62
    assert admin.post("/api/demo/reset").status_code == 204
    assert len(admin.get("/api/datasets").json()) == 12
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    assert admin.post("/api/demo/reset").status_code == 403


# ---------- data requests ----------
def ask(c, dataset=PUBLISHED, area=None):
    return c.post("/api/requests", json={
        "datasetId": dataset, "requester": {"organisation": "Uni", "userId": "user-1", "name": "Forged"}, "purposeCategory": "Other",
        "purpose": "Testing the request pipeline end to end.", "area": area or {"scope": "all"}, "format": "GeoPackage", "acceptedTerms": True,
        "custodian": {"organisation": "Forged", "email": "evil@example.com"},
    })


def test_request_pipeline(client):
    viewer, steward, provider = client("viewer"), client("steward"), client("provider")
    assert ask(client()).status_code == 401
    assert ask(viewer, PENDING).status_code == 404
    r = ask(viewer, area={"scope": "counties", "counties": ["Meru"]}).json()
    assert r["reference"] == "DR-2026-0004" and r["requester"]["name"] == "Demo Data User"
    assert r["custodian"]["organisation"] == "National Mapping Office (sample)"
    assert ask(viewer).status_code == 409  # one open request per dataset

    move = f"/api/requests/{r['id']}/transition"
    assert provider.post(move, json={"status": "approved"}).status_code == 404  # another organisation's request
    assert viewer.post(move, json={"status": "approved"}).status_code == 409
    assert steward.post(move, json={"status": "moreInfo"}).status_code == 400  # needs a note
    assert steward.post(move, json={"status": "moreInfo", "note": "Why?"}).status_code == 200
    assert viewer.post(move, json={"status": "inReview", "note": "Because."}).status_code == 200
    assert f"{r['reference']}: the requester replied" in titles(steward)
    assert steward.post(move, json={"status": "approved"}).status_code == 200
    assert steward.post(move, json={"status": "fulfilled"}).status_code == 400

    deliver, download = f"/api/requests/{r['id']}/deliver", f"/api/requests/{r['id']}/download"
    assert viewer.post(deliver, files={"file": ("a.zip", b"x")}).status_code == 403
    assert steward.post(deliver, files={"none": ("", b"")}).status_code == 400  # part of the dataset: extract needed
    assert viewer.get(download).status_code == 404
    done = steward.post(deliver, data={"note": "Clipped"}, files={"file": ("meru.gpkg", b"extract")}).json()
    assert done["status"] == "fulfilled" and done["delivery"]["url"] == download
    got = viewer.get(download)
    assert got.content == b"extract" and 'DR-2026-0004.gpkg' in got.headers["content-disposition"]
    assert client().get(download).status_code == 401 and provider.get(download).status_code == 404
    assert f"{r['reference']}: your data is ready" in titles(viewer)


def test_deliver_stored_upload(client):
    provider, steward, viewer = client("provider"), client("steward"), client("viewer")
    rec = record()
    upload(provider, rec)
    steward.patch(f"/api/datasets/{rec['id']}/status", json={"status": "published"})
    assert ask(provider, rec["id"]).status_code == 400  # own dataset
    r = ask(viewer, rec["id"]).json()
    provider.post(f"/api/requests/{r['id']}/transition", json={"status": "approved"})
    assert provider.post(f"/api/requests/{r['id']}/deliver", data={"note": ""}, files={"x": ("", b"")}).json()["status"] == "fulfilled"
    got = viewer.get(f"/api/requests/{r['id']}/download")
    with zipfile.ZipFile(io.BytesIO(got.content)) as z:
        assert z.read("points.geojson") == GEOJSON


def test_nobody_decides_their_own_request(client):
    steward = client("steward")
    r = ask(steward, "00000000-0000-4000-8000-000000000004").json()
    assert steward.post(f"/api/requests/{r['id']}/transition", json={"status": "approved"}).status_code == 409
    assert r["id"] not in [x["id"] for x in steward.get("/api/requests/inbox").json()]


# ---------- notifications ----------
def test_inbox_read_state_and_preferences(client):
    c = client("viewer")
    items = c.get("/api/notifications").json()
    assert {i["id"] for i in items} == {"ntf-seed-2", "ntf-seed-3", "ann-seed-1"} and not any(i["read"] for i in items)
    c.put("/api/notifications/read", json={"ids": ["ntf-seed-2"], "read": True})
    c.put("/api/notifications/read", json={"ids": ["ntf-seed-2"], "read": True})
    assert {i["id"] for i in c.get("/api/notifications").json() if i["read"]} == {"ntf-seed-2"}
    c.put("/api/notifications/read", json={"ids": ["ntf-seed-2"], "read": False})
    assert not any(i["read"] for i in c.get("/api/notifications").json())
    c.put("/api/notifications/preferences", json={"announcement": False, "dataset": False, "review": True, "request": True})
    assert {i["id"] for i in c.get("/api/notifications").json()} == {"ntf-seed-2"}


def test_announcements(client):
    admin, viewer = client("admin"), client("viewer")
    body = {"type": "News", "title": "Hello", "body": "World", "audience": "everyone", "important": True}
    assert viewer.post("/api/announcements", json=body).status_code == 403
    assert admin.post("/api/announcements", json={**body, "link": "//evil.example"}).status_code == 422
    draft = admin.post("/api/announcements", json=body).json()
    assert draft["status"] == "draft" and "Hello" not in titles(viewer)
    url = f"/api/announcements/{draft['id']}"
    admin.put(url, json={**body, "publishAt": "2999-01-01T00:00:00Z"})
    assert "Hello" not in titles(viewer)  # scheduled
    assert admin.put(url, json=body).status_code == 409
    sent = admin.post("/api/announcements", json={**body, "title": "Now", "publishAt": "2026-01-01T00:00:00Z"}).json()
    assert "Now" in titles(viewer)
    admin.post(f"/api/announcements/{sent['id']}/withdraw")
    assert "Now" not in titles(viewer)
    stewards = {**body, "title": "Staff", "audience": "stewards", "publishAt": "2026-01-01T00:00:00Z"}
    admin.post("/api/announcements", json=stewards)
    assert "Staff" in titles(client("steward")) and "Staff" not in titles(viewer)
