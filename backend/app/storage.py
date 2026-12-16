"""Uploaded files on disk, and the checks they must pass."""
import hashlib
import re
import shutil
import tempfile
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


def root() -> Path:
    return get_settings().storage_dir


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
    digest, size = hashlib.sha256(), 0
    with target.open("xb") as out:
        while chunk := upload.file.read(1024 * 1024):
            digest.update(chunk)
            size += len(chunk)
            out.write(chunk)
    return {"name": name, "path": rel, "size": size, "sha256": digest.hexdigest()}


def remove(folder: str) -> None:
    shutil.rmtree(root() / folder, ignore_errors=True)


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
    tmp = Path(tempfile.gettempdir()) / f"agric-cop-{uuid.uuid4()}.zip"
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            for name, rel in files:
                z.write(root() / rel, name)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return tmp
