"""
Service status for the dashboard, checked by the server: the browser can't reach most OGC servers itself
(cross-site rules), and only the server knows whether its database, file storage and mail server answer.
Results are shared by every visitor for CACHE_SECONDS, so opening the dashboard never floods the services.
Details of failures go to the log; visitors only see a short, general message.
"""
import logging
import re
import socket
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from sqlalchemy import text

from . import storage
from .config import get_settings
from .db import get_engine

log = logging.getLogger("agric_cop.status")

CACHE_SECONDS = 30
TIMEOUT = 8.0
SLOW_MS = 1500  # SLOW_MS in src/components/ServiceStatusPanel.tsx
WORKSPACE = "datahub"  # WORKSPACE in src/lib/services.ts

PORTAL = [("database", "Database"), ("storage", "File storage (NAS)"), ("email", "Email (password reset)")]
OGC = [
    ("OGC:WMS", "raster"), ("OGC:WCS", "raster"), ("OGCAPI:Processes", "raster"),
    ("OGC:WFS", "vector"), ("OGCAPI:Features", "vector"),
]
EXPECT = {
    "OGC:WMS": re.compile(r"WMS_Capabilities|WMT_MS_Capabilities"),
    "OGC:WCS": re.compile(r"Capabilities"),
    "OGC:WFS": re.compile(r"WFS_Capabilities"),
    "OGCAPI:Features": re.compile(r'"collections"\s*:'),
    "OGCAPI:Processes": re.compile(r'"processes"\s*:'),
}

_lock = threading.Lock()
_cached: tuple[float, dict] | None = None


def _url(protocol: str) -> str | None:
    """Same addresses as serviceRootUrl in src/lib/services.ts; None when that server isn't configured"""
    s = get_settings()
    base, api = (s.ogc_base_url or "").rstrip("/"), (s.ogc_api_url or "").rstrip("/")
    return {
        "OGC:WMS": base and f"{base}/{WORKSPACE}/wms?service=WMS&version=1.3.0&request=GetCapabilities",
        "OGC:WCS": base and f"{base}/{WORKSPACE}/wcs?service=WCS&version=2.0.1&request=GetCapabilities",
        "OGC:WFS": base and f"{base}/{WORKSPACE}/wfs?service=WFS&version=2.0.0&request=GetCapabilities",
        "OGCAPI:Features": api and f"{api}/collections?f=json",
        "OGCAPI:Processes": api and f"{api}/processes?f=json",
    }[protocol] or None


def _result(status: str, message: str, started: float | None = None) -> dict:
    out = {"status": status, "message": message}
    if started is not None:
        out["latencyMs"] = round((time.monotonic() - started) * 1000)
    return out


def _timed(ok_message: str, started: float) -> dict:
    r = _result("operational", ok_message, started)
    if r["latencyMs"] > SLOW_MS:
        r.update(status="degraded", message="Responding slowly")
    return r


def check_database() -> dict:
    started = time.monotonic()
    try:
        with get_engine().connect() as c:
            c.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001 - any failure means down
        log.exception("Status: database unavailable")
        return _result("down", "Not answering", started)
    return _timed("Responding normally", started)


def check_storage() -> dict:
    started = time.monotonic()
    reason = storage.check()
    if reason:
        log.error("Status: file storage unavailable: %s", reason)
        return _result("down", "Unavailable: uploads and downloads are refused", started)
    return _timed("Responding normally", started)


def check_email() -> dict:
    """Only that the mail server accepts connections; a test email is `manage.py send-test-email`."""
    s = get_settings()
    if not s.smtp_host:
        return _result("notConfigured", "No mail server set (SMTP_HOST)")
    started = time.monotonic()
    try:
        socket.create_connection((s.smtp_host, s.smtp_port), timeout=TIMEOUT).close()
    except OSError as e:
        log.error("Status: mail server %s:%s unreachable: %s", s.smtp_host, s.smtp_port, e)
        return _result("down", "Mail server not reachable", started)
    return _timed("Mail server reachable", started)


def check_ogc(protocol: str) -> dict:
    url = _url(protocol)
    if not url:
        return _result("notConfigured", "No map server connected yet")
    started = time.monotonic()
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "agric-cop-status"})
        with urllib.request.urlopen(req, timeout=TIMEOUT) as res:
            body = res.read(2_000_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        log.error("Status: %s answered HTTP %s", url, e.code)
        return _result("down", f"HTTP {e.code}", started)
    except Exception as e:  # noqa: BLE001 - timeouts, DNS, refused, TLS
        log.error("Status: %s unreachable: %s", url, e)
        timed_out = isinstance(e, TimeoutError) or "timed out" in str(e)
        return _result("down", f"No response within {TIMEOUT:.0f} s" if timed_out else "Unreachable", started)
    if re.search(r"ServiceException|ExceptionReport", body):
        return _result("degraded", "Returned an error report", started)
    if not EXPECT[protocol].search(body):
        return _result("degraded", "Unexpected response", started)
    return _timed("Responding normally", started)


def _check_all() -> dict:
    jobs = {"database": check_database, "storage": check_storage, "email": check_email}
    jobs |= {p: (lambda p=p: check_ogc(p)) for p, _ in OGC}
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        done = {k: pool.submit(f) for k, f in jobs.items()}
        results = {k: f.result() for k, f in done.items()}
    return {
        "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "services": [{"id": "api", "name": "Portal API", "group": "portal", **_result("operational", "Responding normally")}]
        + [{"id": k, "name": name, "group": "portal", **results[k]} for k, name in PORTAL]
        + [{"id": p, "group": "data", "dataType": t, **results[p]} for p, t in OGC],
    }


def current() -> dict:
    """The latest results, checked again when older than CACHE_SECONDS. One check runs at a time."""
    global _cached
    with _lock:
        if _cached is None or time.monotonic() - _cached[0] > CACHE_SECONDS:
            _cached = (time.monotonic(), _check_all())
        return _cached[1]


def forget() -> None:
    global _cached
    with _lock:
        _cached = None
