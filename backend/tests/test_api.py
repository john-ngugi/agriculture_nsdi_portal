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
ENV = "Environmental Monitoring Centre (sample)"  # organisation of the demo provider and organisational admin (steward@)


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
    assert len(client("admin").get("/api/datasets").json()) == 12
    # organisational admins see only their own organisation's drafts
    theirs = [d for d in client("steward").get("/api/datasets").json() if d["publication"] != "published"]
    assert all(d["metadata"]["pointOfContact"]["organisationName"] == ENV for d in theirs)
    assert client("steward").get(f"/api/datasets/{PENDING}").status_code == 404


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
    assert admin.post("/api/demo/reset").status_code == 404
    assert admin.post("/api/demo/synthetic?n=50").status_code == 404


# ---------- data requests ----------
def ask(c, dataset=PUBLISHED, area=None):
    return c.post("/api/requests", json={
        "datasetId": dataset, "requester": {"organisation": "Uni", "userId": "user-1", "name": "Forged"}, "purposeCategory": "Other",
        "purpose": "Testing the request pipeline end to end.", "area": area or {"scope": "all"}, "format": "GeoPackage", "acceptedTerms": True,
        "custodian": {"organisation": "Forged", "email": "evil@example.com"},
    })


def test_request_pipeline(client):
    viewer, steward, provider = client("viewer"), client("admin"), client("provider")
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
    assert {i["id"] for i in items} == {"ntf-seed-2", "ntf-seed-3"} and not any(i["read"] for i in items)
    c.put("/api/notifications/read", json={"ids": ["ntf-seed-2"], "read": True})
    c.put("/api/notifications/read", json={"ids": ["ntf-seed-2"], "read": True})
    assert {i["id"] for i in c.get("/api/notifications").json() if i["read"]} == {"ntf-seed-2"}
    c.put("/api/notifications/read", json={"ids": ["ntf-seed-2"], "read": False})
    assert not any(i["read"] for i in c.get("/api/notifications").json())
    c.put("/api/notifications/preferences", json={"announcement": False, "dataset": False, "review": True, "request": True})
    assert {i["id"] for i in c.get("/api/notifications").json()} == {"ntf-seed-2"}


def test_announcements_stay_in_the_organisation(client):
    boss, provider, viewer = client("steward"), client("provider"), client("viewer")
    url = f"/api/organisations/{org_id(boss)}/announcements"
    body = {"type": "News", "title": "Hello", "body": "World", "important": True}
    assert "Metadata clinic this Friday" in titles(provider) and "Metadata clinic this Friday" not in titles(viewer)
    assert provider.post(url, json=body).status_code == viewer.post(url, json=body).status_code == 403
    assert boss.post(url, json={**body, "link": "//evil.example"}).status_code == 422
    draft = boss.post(url, json=body).json()
    assert draft["status"] == "draft" and "Hello" not in titles(provider)
    boss.put(f"{url}/{draft['id']}", json={**body, "publishAt": "2999-01-01T00:00:00Z"})
    assert "Hello" not in titles(provider)  # scheduled
    assert boss.put(f"{url}/{draft['id']}", json=body).status_code == 409
    sent = boss.post(url, json={**body, "title": "Now", "publishAt": "2026-01-01T00:00:00Z"}).json()
    assert "Now" in titles(provider) and "Now" not in titles(viewer)
    other = f"/api/organisations/{org_id(boss, 'National Mapping Office (sample)')}/announcements"
    assert boss.post(other, json=body).status_code == 403
    assert client("admin").post(f"{other}/{sent['id']}/withdraw").status_code == 404
    boss.post(f"{url}/{sent['id']}/withdraw")
    assert "Now" not in titles(provider)
    # nobody writes platform-wide announcements any more
    assert client("admin").post("/api/announcements", json=body).status_code == 404


# ---------- organisations ----------
def org_id(c, name=ENV):
    return next(o["id"] for o in c.get("/api/organisations").json() if o["name"] == name)


def test_org_admin_manages_only_their_own_organisation(client):
    boss, admin = client("steward"), client("admin")
    own, other = org_id(boss), org_id(boss, "National Mapping Office (sample)")
    assert {u["email"].split("@")[0] for u in boss.get(f"/api/organisations/{own}/members").json()} == {"steward", "provider"}
    for path in ("members", "invitations", "announcements"):
        assert boss.get(f"/api/organisations/{other}/{path}").status_code == 403
        assert admin.get(f"/api/organisations/{other}/{path}").status_code == 200
        assert client("provider").get(f"/api/organisations/{own}/{path}").status_code == 403
    assert boss.put(f"/api/organisations/{other}", json={"description": "x"}).status_code == 403
    assert boss.post("/api/organisations", json={"name": "New"}).status_code == 403
    assert boss.get("/api/users").status_code == 403
    # data of other organisations: no approving, no deleting
    assert boss.patch(f"/api/datasets/{PENDING}/status", json={"status": "published"}).status_code == 404
    assert boss.delete(f"/api/datasets/{PUBLISHED}").status_code == 403
    assert admin.patch(f"/api/datasets/{PENDING}/status", json={"status": "published"}).status_code == 200
    assert boss.delete("/api/datasets/00000000-0000-4000-8000-000000000010").status_code == 204  # its own, published


def test_uploads_belong_to_the_uploaders_organisation(client):
    rec = record()
    rec["metadata"]["pointOfContact"] = {**rec["metadata"]["pointOfContact"], "organisationName": "National Mapping Office (sample)"}
    made = upload(client("provider"), rec).json()
    assert made["metadata"]["pointOfContact"]["organisationName"] == ENV
    assert upload(client("admin"), {**rec, "id": str(uuid.uuid4())}).json()["metadata"]["pointOfContact"]["organisationName"] != ENV


def test_members(client):
    boss, provider = client("steward"), client("provider")
    url = f"/api/organisations/{org_id(boss)}/members"
    new = client()
    user = new.post("/api/auth/register", json={
        "email": "new@example.ke", "password": STRONG, "name": "New Person", "organisation": ENV.upper(), "role": "publisher"}).json()
    assert user["organisation"] == ENV and not user["organisationVerified"]
    assert f"New Person asks to join {ENV}" in titles(boss)
    assert boss.patch(f"{url}/{user['id']}", json={"role": "admin"}).status_code == 422  # superadmins are out of reach
    assert boss.patch(f"{url}/user-1", json={"role": "viewer"}).status_code == 404
    assert boss.patch(f"{url}/user-2", json={"role": "viewer"}).status_code == 400  # themselves
    assert boss.patch(f"{url}/{user['id']}", json={"role": "orgAdmin"}).json()["organisationVerified"]
    new.post("/api/auth/login", json={"email": "new@example.ke", "password": STRONG})
    assert new.get(url).status_code == 200

    rec = record(publication="draft")
    upload(provider, rec)
    assert boss.delete(f"{url}/user-3").status_code == 204
    me = provider.get("/api/auth/me").json()
    assert me["role"] == "viewer" and me["organisation"] == ""
    assert provider.get(f"/api/datasets/{rec['id']}").status_code == 404  # the data stays with the organisation
    assert boss.get(f"/api/datasets/{rec['id']}").status_code == 200
    # moving to another organisation doesn't carry administrator rights along
    moved = new.put("/api/account/profile", json={"name": "New Person", "organisation": "National Mapping Office (sample)"}).json()
    assert moved["role"] == "publisher" and not moved["organisationVerified"] and new.get(url).status_code == 403


def test_invitations(client):
    boss = client("steward")
    url = f"/api/organisations/{org_id(boss)}/invitations"
    assert boss.post(url, json={"email": "provider@datahub.example.ke"}).status_code == 409
    assert boss.post(url, json={"email": "a@example.ke", "role": "admin"}).status_code == 422
    first = boss.post(url, json={"email": "A@example.ke", "role": "publisher"}).json()["token"]
    token = boss.post(url, json={"email": "a@example.ke", "role": "publisher"}).json()["token"]
    assert token not in boss.get(url).text
    c = client()
    assert c.post("/api/invitations/lookup", json={"token": first}).status_code == 404  # replaced
    assert c.post("/api/invitations/lookup", json={"token": token}).json()["organisation"]["name"] == ENV
    assert client("viewer").post("/api/invitations/accept", json={"token": token}).status_code == 403  # someone else's
    assert c.post("/api/invitations/accept", json={"token": token, "name": "A", "password": "weak"}).status_code == 400
    made = c.post("/api/invitations/accept", json={"token": token, "name": "A", "password": STRONG}).json()
    assert made["email"] == "a@example.ke" and made["role"] == "publisher" and made["organisationVerified"]
    assert c.post("/api/invitations/accept", json={"token": token, "name": "A", "password": STRONG}).status_code == 404  # used
    # an existing account joins by signing in
    body = boss.post(url, json={"email": "viewer@datahub.example.ke", "role": "viewer"}).json()
    assert c.post("/api/invitations/accept", json={"token": body["token"], "name": "V", "password": STRONG}).status_code == 409
    viewer = client("viewer")
    assert viewer.post("/api/invitations/accept", json={"token": body["token"]}).json()["organisation"] == ENV
    cancelled = boss.post(url, json={"email": "b@example.ke"}).json()
    boss.delete(f"{url}/{cancelled['invitation']['id']}")
    assert c.post("/api/invitations/lookup", json={"token": cancelled["token"]}).status_code == 404


def test_branding(client):
    boss, anon = client("steward"), client()
    url = f"/api/organisations/{org_id(boss)}"
    assert boss.put(url, json={"website": "javascript:alert(1)"}).status_code == 422
    assert boss.put(url, json={"description": "We watch the land.", "accent": "#198038", "website": "https://env.example.ke"}).status_code == 200
    assert boss.put(f"{url}/logo", content=b"<svg onload=alert(1)>").status_code == 400
    assert boss.put(f"{url}/logo", content=b"\x89PNG\r\n\x1a\n" + b"0" * 600_000).status_code == 413
    png = b"\x89PNG\r\n\x1a\nrest"
    assert client("provider").put(f"{url}/logo", content=png).status_code == 403
    logo = boss.put(f"{url}/logo", content=png).json()["logo"]
    got = anon.get(logo)
    assert got.content == png and got.headers["content-type"] == "image/png"
    assert "logo" not in boss.delete(f"{url}/logo").json() and anon.get(logo).status_code == 404


def test_platform_news_is_automatic(client):
    admin = client("admin")
    assert admin.post("/api/organisations", json={"name": "Tea Board"}).status_code == 201
    assert admin.post("/api/organisations", json={"name": "tea board"}).status_code == 409
    assert "New organisation: Tea Board" in titles(client("viewer"))


# ---------- restrictions ----------
def test_four_active_api_keys(client):
    c = client("viewer")
    make = lambda: c.post("/api/account/keys", json={"name": "k", "scopes": ["catalogue:read"]})  # noqa: E731
    made = [make() for _ in range(4)]
    assert all(m.status_code == 201 for m in made) and make().status_code == 409
    c.delete(f"/api/account/keys/{made[0].json()['key']['id']}")
    assert make().status_code == 201  # revoked keys don't count


def test_only_public_data_under_an_open_licence(client):
    c = client("provider")
    assert upload(c, record(classification="restricted")).status_code == 422
    assert upload(c, record(accessConstraints="restricted")).status_code == 422
    assert upload(c, record(otherConstraints="All rights reserved")).status_code == 422
    assert upload(c, record(otherConstraints="ODbL 1.0")).status_code == 201
    assert len(c.get("/api/datasets", params={"licence": "ODbL 1.0"}).json()) == 1


# ---------- data on the map ----------
def test_map_shows_the_stored_data(client, tmp_path):
    import fiona

    c = client("provider")
    rec = record()
    upload(c, rec)
    url = f"/api/datasets/{rec['id']}/map"
    got = c.get(url).json()
    assert got["kind"] == "vector" and got["total"] == got["shown"] == 1
    assert got["geojson"]["geometries"] == [{"type": "Point", "coordinates": [36.8, -1.3]}]
    assert "properties" not in c.get(url).text and c.get(f"{url}.png").status_code == 404
    assert c.get(f"/api/datasets/{rec['id']}").json()["hasFile"] is True
    assert client().get(url).status_code == 404  # unpublished data stays private
    assert client().get(f"/api/datasets/{PUBLISHED}/map").status_code == 404  # sample without a file

    raster = record("GeoTIFF", spatialRepresentationType="grid")
    upload(c, raster, ("r.tif", tiff()))
    got = c.get(f"/api/datasets/{raster['id']}/map").json()
    assert got["kind"] == "raster" and np.allclose(got["bounds"], [36, -2, 37, -1], atol=0.01)
    assert c.get(got["url"]).content.startswith(b"\x89PNG") and client().get(got["url"]).status_code == 404

    table = {**record("CSV"), "technical": {"latitudeColumn": "N", "longitudeColumn": "E"}}
    table["metadata"]["referenceSystem"] = {"code": "32737", "codeSpace": "EPSG"}  # metres, not degrees
    upload(c, table, ("t.csv", b"N,E\n9857312,257423\n,\nx,1\n"))
    got = c.get(f"/api/datasets/{table['id']}/map").json()
    assert got["total"] == 1 and np.allclose(got["geojson"]["geometries"][0]["coordinates"], [36.82, -1.29], atol=0.001)

    # a projected, zipped shapefile
    schema = {"geometry": "Polygon", "properties": {"secret": "str"}}
    square = [(250000, 9850000), (250000, 9860000), (260000, 9860000), (260000, 9850000), (250000, 9850000)]
    with fiona.open(tmp_path / "s.shp", "w", driver="ESRI Shapefile", crs="EPSG:32737", schema=schema) as out:
        out.write({"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [square]}, "properties": {"secret": "hidden"}})
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for e in ("shp", "shx", "dbf", "prj"):
            z.write(tmp_path / f"s.{e}", f"s.{e}")
    shp = record("Shapefile")
    upload(c, shp, ("s.zip", buf.getvalue()))
    res = c.get(f"/api/datasets/{shp['id']}/map")
    assert res.json()["geojson"]["geometries"][0]["type"] == "Polygon" and "hidden" not in res.text
    assert 36 < res.json()["bounds"][0] < 37
