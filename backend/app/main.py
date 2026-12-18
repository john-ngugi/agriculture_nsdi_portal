"""
Agric CoP API. Start everything with `python backend/manage.py dev`; interactive docs are at /api/docs.
"""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from . import routes_accounts, routes_datasets, routes_notifications, routes_organisations, routes_requests, status, storage
from .config import get_settings
from .db import get_engine

log = logging.getLogger("agric_cop")


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Without the storage the API still starts: browsing needs only the database, and uploads are refused
    settings = get_settings()
    log.info("Starting in %s mode%s", settings.environment, " with demo data" if settings.demo_mode else "")
    reason = await run_in_threadpool(storage.check)
    if reason:
        log.error("File storage unavailable at startup, uploads and downloads are refused: %s", reason)
    else:
        log.info("File storage ready at %s", get_settings().storage_dir)
        await run_in_threadpool(storage.clean_tmp)
    yield


# Interactive docs are a development aid; production serves them only with API_DOCS=true
_docs = get_settings().api_docs
app = FastAPI(
    title="Agric CoP API", docs_url="/api/docs" if _docs else None, redoc_url=None,
    openapi_url="/api/openapi.json" if _docs else None, lifespan=lifespan,
)

for module in (routes_accounts, routes_organisations, routes_datasets, routes_requests, routes_notifications):
    app.include_router(module.router)


@app.get("/api/config")
def config() -> dict:
    return {"demoMode": get_settings().demo_mode}


@app.get("/api/status")
def service_status() -> dict:
    """Public: what the dashboard's status card shows. Checked by the server, at most every 30 seconds."""
    return status.current()


@app.get("/api/health")
def health() -> JSONResponse:
    """For the Docker healthcheck and monitoring. Reasons go to the log, not to the public."""
    try:
        with get_engine().connect() as c:
            c.execute(text("SELECT 1"))
        database = True
    except Exception:  # noqa: BLE001 - any failure means unhealthy
        log.exception("Database unavailable")
        database = False
    reason = storage.check()
    if reason:
        log.error("File storage unavailable: %s", reason)
    ok = database and not reason
    return JSONResponse({"status": "ok" if ok else "unavailable", "database": database, "storage": not reason}, 200 if ok else 503)


@app.exception_handler(RequestValidationError)
async def invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
    """One readable message, like every other error, instead of a list"""
    first = exc.errors()[0]
    field = ".".join(str(p) for p in first["loc"] if p not in ("body", "query", "path"))
    return JSONResponse({"detail": f"{field}: {first['msg']}" if field else first["msg"]}, 422)
