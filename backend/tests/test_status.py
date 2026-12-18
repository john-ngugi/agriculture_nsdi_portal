"""GET /api/status: what the dashboard's status card shows, checked by the server."""
import socket
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app import status, storage
from app.config import get_settings


def services(client) -> dict:
    r = client().get("/api/status")  # public
    assert r.status_code == 200
    return {s["id"]: s for s in r.json()["services"]}


def test_nothing_is_made_up(client):
    s = services(client)
    assert [k for k in s] == ["api", "database", "storage", "email",
                              "OGC:WMS", "OGC:WCS", "OGCAPI:Processes", "OGC:WFS", "OGCAPI:Features"]
    assert {s[k]["status"] for k in ("api", "database", "storage")} == {"operational"}
    # No mail server and no map server configured: said plainly, with no invented response times
    for k in ("email", "OGC:WMS", "OGC:WCS", "OGCAPI:Processes", "OGC:WFS", "OGCAPI:Features"):
        assert s[k]["status"] == "notConfigured" and "latencyMs" not in s[k]


def test_storage_down_without_details(client, monkeypatch):
    monkeypatch.setattr(storage, "check", lambda: "/data has no marker file .agric-cop-storage")
    s = services(client)["storage"]
    assert s["status"] == "down" and "marker" not in s["message"]  # reasons go to the log only


def test_results_are_shared_for_a_while(client, monkeypatch):
    calls = []
    real = status.check_database
    monkeypatch.setattr(status, "check_database", lambda: calls.append(1) or real())
    services(client)
    services(client)
    assert len(calls) == 1
    status.forget()
    services(client)
    assert len(calls) == 2


@pytest.fixture
def map_server(monkeypatch):
    """A stand-in GeoServer / pygeoapi; `replies` maps a path prefix to (HTTP status, body)."""
    replies: dict[str, tuple[int, str]] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            code, body = next((v for k, v in replies.items() if self.path.startswith(k)), (404, "not found"))
            self.send_response(code)
            self.end_headers()
            self.wfile.write(body.encode())

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(get_settings(), "ogc_base_url", f"{base}/geoserver")
    monkeypatch.setattr(get_settings(), "ogc_api_url", f"{base}/ogcapi/")
    yield replies
    server.shutdown()


def test_map_services(client, map_server):
    map_server.update({
        "/geoserver/datahub/wms": (200, "<WMS_Capabilities version='1.3.0'/>"),
        "/geoserver/datahub/wcs": (200, "<ows:ExceptionReport><ows:Exception/></ows:ExceptionReport>"),
        "/geoserver/datahub/wfs": (500, "boom"),
        "/ogcapi/collections": (200, '{"collections": []}'),
        "/ogcapi/processes": (200, "<html>login</html>"),
    })
    s = services(client)
    assert s["OGC:WMS"]["status"] == "operational" and s["OGC:WMS"]["latencyMs"] >= 0
    assert s["OGC:WCS"]["status"] == "degraded"
    assert s["OGC:WFS"] == {**s["OGC:WFS"], "status": "down", "message": "HTTP 500"}
    assert s["OGCAPI:Features"]["status"] == "operational"
    assert s["OGCAPI:Processes"]["status"] == "degraded"  # answers, but not with a processes list


def test_unreachable_map_server(client, monkeypatch):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]  # nothing listens here once closed
    monkeypatch.setattr(get_settings(), "ogc_base_url", f"http://127.0.0.1:{port}/geoserver")
    s = services(client)
    assert s["OGC:WMS"]["status"] == "down" and s["OGCAPI:Features"]["status"] == "notConfigured"


def test_mail_server(client, monkeypatch):
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    monkeypatch.setattr(get_settings(), "smtp_host", "127.0.0.1")
    monkeypatch.setattr(get_settings(), "smtp_port", listener.getsockname()[1])
    assert services(client)["email"]["status"] == "operational"
    listener.close()
    status.forget()
    assert services(client)["email"]["status"] == "down"
