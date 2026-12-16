"""
Agric CoP API. Start everything with `python backend/manage.py dev`; interactive docs are at /api/docs.
"""
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import routes_accounts, routes_datasets, routes_notifications, routes_organisations, routes_requests
from .config import get_settings

app = FastAPI(title="Agric CoP API", docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")

for module in (routes_accounts, routes_organisations, routes_datasets, routes_requests, routes_notifications):
    app.include_router(module.router)


@app.get("/api/config")
def config() -> dict:
    return {"demoMode": get_settings().demo_mode}


@app.exception_handler(RequestValidationError)
async def invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
    """One readable message, like every other error, instead of a list"""
    first = exc.errors()[0]
    field = ".".join(str(p) for p in first["loc"] if p not in ("body", "query", "path"))
    return JSONResponse({"detail": f"{field}: {first['msg']}" if field else first["msg"]}, 422)
