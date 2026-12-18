"""
Uploaded files on disk, and the checks they must pass.

In production STORAGE_DIR is a NAS share. Every write first checks that the share is there and is ours
(the marker file holds STORAGE_ID), so an unmounted share's empty folder is never written to. Files are
written under .tmp and renamed into place, so a dropped connection never leaves a half file under a real name.
"""
import hashlib
import logging
import os
import re
import shutil
import threading
import time
import uuid
import zipfile
from pathlib import Path

import fiona
import rasterio
from fastapi import HTTPException, Request
from fiona.errors import FionaError
from rasterio.errors import RasterioError
from starlette.datastructures import FormData, UploadFile

from .config import get_settings

SHAPEFILE_PARTS = {".shp", ".shx", ".dbf", ".prj", ".cpg"}
EXTENSIONS = {
    "GPKG": {".gpkg"}, "GeoTIFF": {".tif", ".tiff"}, "Shapefile": SHAPEFILE_PARTS | {".zip"},
    "GeoJSON": {".geojson", ".json"}, "CSV": {".csv", ".txt"},
    "XLSX": {".xlsx", ".csv"},  # the portal sends the chosen sheet and columns as CSV
}


MARKER = ".agric-cop-storage"
TMP = ".tmp"  # on the share itself, so the final rename is atomic
UNAVAILABLE = "File storage is unavailable at the moment. Please try again later."

log = logging.getLogger("agric_cop.storage")


def root() -> Path:
    return get_settings().storage_dir


def cache() -> Path:
    """Rebuildable files (map previews, temporary ZIPs), kept on local disk."""
    return get_settings().cache_dir


# ---------- availability ----------
def _probe() -> str | None:
    """None when files can be stored, otherwise why not."""
    settings = get_settings()
    if settings.storage_id:
        try:
            found = (root() / MARKER).read_text(encoding="utf-8").strip()
        except FileNotFoundError:
            return f"{MARKER} is missing from {root()}: the NAS share is probably not mounted."
        if found != settings.storage_id:
            return f"{MARKER} in {root()} belongs to another installation (STORAGE_ID differs)."
    tmp = root() / TMP
    tmp.mkdir(parents=True, exist_ok=True)
    probe = tmp / f"probe-{uuid.uuid4().hex}"
    probe.write_bytes(b"ok")
    probe.unlink()
    return None


_running: threading.Thread | None = None
_lock = threading.Lock()
_last: tuple[float, str | None] = (0.0, None)
RECHECK_SECONDS = 5  # a healthy answer is reused briefly, so busy pages don't probe the NAS on every request


def check() -> str | None:
    """Like _probe, but gives up after STORAGE_TIMEOUT: a dead NFS server blocks file calls indefinitely."""
    global _running, _last
    if _last[1] is None and time.monotonic() - _last[0] < RECHECK_SECONDS:
        return None
    result: list[str | None] = ["The storage did not answer in time."]

    def run() -> None:
        try:
            result[0] = _probe()
        except OSError as e:
            result[0] = f"{root()} can't be written: {e.strerror or e}."

    with _lock:
        if _running and _running.is_alive():  # an earlier check is still stuck: don't pile up threads
            return result[0]
        _running = threading.Thread(target=run, daemon=True, name="storage-check")
        _running.start()
        thread = _running
    thread.join(get_settings().storage_timeout)
    reason = result[0] if not thread.is_alive() else "The storage did not answer in time."
    _last = (time.monotonic(), reason)
    return reason


def forget_check() -> None:
    """Next check() asks the storage again (tests, and after init-storage)."""
    global _last
    _last = (0.0, None)


def require() -> None:
    """Call before any request that reads or writes stored files."""
    reason = check()
    if reason:
        log.error("Storage unavailable: %s", reason)
        raise HTTPException(503, UNAVAILABLE)


def clean_tmp(max_age_hours: float = 24) -> None:
    """Removes what interrupted uploads left behind. Recent files may belong to uploads still running."""
    cutoff = time.time() - max_age_hours * 3600
    for folder in (root() / TMP, cache() / "tmp"):
        if not folder.is_dir():
            continue
        for f in folder.iterdir():
            try:
                if f.is_file() and f.stat().st_mtime < cutoff:
                    f.unlink()
            except OSError:
                pass


async def read_form(request: Request) -> FormData:
    """Checks the size before reading the body. Call only after the caller is known to be allowed."""
    length = request.headers.get("content-length", "")
    if not length.isdigit():
        raise HTTPException(411, "The upload must state its size.")
    limit = get_settings().max_upload_mb
    if int(length) > limit * 1024 * 1024:
        raise HTTPException(413, f"Uploads are limited to {limit:,} MB.")
    return await request.form(max_files=10, max_fields=5, max_part_size=4 * 1024 * 1024)


def uploads(form: FormData, field: str) -> list[UploadFile]:
    return [f for f in form.getlist(field) if isinstance(f, UploadFile) and f.filename]


def safe_name(name: str) -> str:
    name = re.sub(r"[^\w.\- ]+", "_", name.replace("\\", "/").rsplit("/", 1)[-1]).strip(". ")
    stem, dot, ext = name.rpartition(".")
    return f"{stem[:120]}{dot}{ext[:10]}" if dot else name[:120] or "file"


def save(upload: UploadFile, folder: str) -> dict:
    """Stores one file; returns its name, path relative to the storage folder, size and checksum."""
    name = safe_name(upload.filename or "file")
    # prefix: names such as CON.tif are reserved on Windows
    rel = f"{folder}/u_{name}"
    target = root() / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        raise FileExistsError(target)
    (root() / TMP).mkdir(exist_ok=True)
    part = root() / TMP / f"{uuid.uuid4().hex}.part"
    digest, size = hashlib.sha256(), 0
    try:
        with part.open("xb") as out:
            while chunk := upload.file.read(1024 * 1024):
                digest.update(chunk)
                size += len(chunk)
                out.write(chunk)
            out.flush()
            os.fsync(out.fileno())  # on the NAS before it gets its real name
        os.replace(part, target)
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    return {"name": name, "path": rel, "size": size, "sha256": digest.hexdigest()}


def write_bytes(rel: str, data: bytes) -> None:
    """Small files (logos), written the same safe way."""
    target = root() / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    (root() / TMP).mkdir(exist_ok=True)
    part = root() / TMP / f"{uuid.uuid4().hex}.part"
    try:
        with part.open("xb") as out:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        os.replace(part, target)
    except BaseException:
        part.unlink(missing_ok=True)
        raise


def remove(folder: str) -> None:
    shutil.rmtree(root() / folder, ignore_errors=True)


def remove_cache(folder: str) -> None:
    shutil.rmtree(cache() / folder, ignore_errors=True)


def check_selection(fmt: str, names: list[str]) -> None:
    exts = [Path(n).suffix.lower() for n in names]
    if not names:
        raise HTTPException(400, "Attach the data file.")
    if any(e not in EXTENSIONS[fmt] for e in exts):
        raise HTTPException(400, f"The file type doesn't match the {fmt} format.")
    if len({n.lower() for n in names}) != len(names):
        raise HTTPException(400, "Two files have the same name.")
    if fmt == "Shapefile" and ".zip" not in exts:
        missing = [e for e in (".shp", ".shx", ".dbf") if e not in exts]
        if missing:
            raise HTTPException(400, f"Shapefile is missing required component(s): {', '.join(missing)}.")
        if len({Path(n).stem.lower() for n in names}) != 1:
            raise HTTPException(400, "Shapefile components must share one name.")
    elif len(names) > 1:
        raise HTTPException(400, "Upload one dataset at a time.")


def check_contents(fmt: str, paths: list[Path]) -> None:
    """The file must open as what it claims to be. Drivers are named, so GDAL can't be led to another one."""
    main = next((p for p in paths if p.suffix.lower() == ".shp"), paths[0])
    try:
        if fmt == "GeoTIFF":
            rasterio.open(main, driver="GTiff").close()
        elif fmt == "GPKG":
            try:
                fiona.open(main, enabled_drivers=["GPKG"]).close()
            except FionaError:  # a GeoPackage may hold rasters only
                rasterio.open(main, driver="GPKG").close()
        elif fmt == "Shapefile":
            source = f"zip://{main.as_posix()}" if main.suffix.lower() == ".zip" else main
            fiona.open(source, enabled_drivers=["ESRI Shapefile"]).close()
        elif fmt == "GeoJSON":
            fiona.open(main, enabled_drivers=["GeoJSON"]).close()
        elif main.suffix.lower() == ".xlsx":
            with zipfile.ZipFile(main) as z:
                z.getinfo("xl/workbook.xml")
        else:
            with main.open("rb") as f:
                if b"\0" in f.read(4096):
                    raise ValueError("not a text file")
    except (RasterioError, FionaError, zipfile.BadZipFile, KeyError, ValueError, OSError) as e:
        raise HTTPException(400, f"The file could not be read as {fmt}. It may be damaged or in another format.") from e


def bundle(files: list[tuple[str, str]]) -> Path:
    """Zips (name, stored path) pairs to a temporary file the caller must delete."""
    (cache() / "tmp").mkdir(parents=True, exist_ok=True)
    tmp = cache() / "tmp" / f"bundle-{uuid.uuid4()}.zip"
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            for name, rel in files:
                z.write(root() / rel, name)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return tmp
