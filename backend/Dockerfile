# Agric CoP API. Built by deploy/docker-compose.yml; see deploy/UBUNTU.md.
FROM docker.io/library/python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1

# The user the API runs as. It must be the user the NAS share lets write (deploy/.env: NAS_UID, NAS_GID).
ARG APP_UID=1000
ARG APP_GID=1000

# fiona's wheel expects the system's XML parser library
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
# rasterio, fiona, pyproj and shapely wheels bring their own GDAL / PROJ / GEOS
COPY requirements.txt .
RUN pip install --root-user-action=ignore -r requirements.txt
COPY manage.py ./
COPY app ./app

# Named volumes copy this owner when first created (/cache; /data only matters for a local test volume,
# the NAS share's own permissions apply when it is mounted)
RUN mkdir -p /cache /data && chown "${APP_UID}:${APP_GID}" /cache /data
USER ${APP_UID}:${APP_GID}

EXPOSE 8010
# setup creates missing tables (and demo data when DEMO_MODE=true), then the API starts
CMD ["sh", "-c", "python manage.py setup && exec uvicorn app.main:app --host 0.0.0.0 --port 8010 --proxy-headers --forwarded-allow-ips='*'"]
