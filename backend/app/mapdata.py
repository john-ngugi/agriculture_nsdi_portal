"""Draws a stored upload on the coverage map: simplified shapes for vectors, a small picture for rasters."""
import csv
import json
import math
import os
import uuid
from pathlib import Path

import fiona
import numpy as np
import rasterio
import shapely
from fastapi import HTTPException
from fiona.errors import FionaError
from pyproj import Transformer
from pyproj.exceptions import ProjError
from rasterio.crs import CRS
from rasterio.enums import ColorInterp
from rasterio.errors import RasterioError
from rasterio.io import MemoryFile
from rasterio.transform import array_bounds
from rasterio.vrt import WarpedVRT
from rasterio.warp import calculate_default_transform
from shapely.errors import ShapelyError
from shapely.geometry import shape

from . import storage
from .models import Dataset

MAX_FEATURES = 5000
MAX_PIXELS = 1024  # longest side of a raster picture
VERSION = 1  # change when the drawing changes, so old cached files are ignored
# dark to bright, readable on light and dark maps
RAMP = np.array([[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]], dtype=float)


def _folder(d: Dataset) -> Path:
    """Map previews can be rebuilt from the upload, so they live in the local cache, not on the NAS."""
    return storage.cache() / "maps" / d.id / f"map{VERSION}"


def describe(d: Dataset) -> dict:
    """JSON for the map. Shapes only: attributes are obtained through the services or a data request."""
    if not d.files:
        raise HTTPException(404, "No file is stored for this dataset.")
    folder = _folder(d)
    target = folder / "map.json"
    if not target.is_file():
        storage.require()
        paths = [storage.root() / f.path for f in d.files]
        try:
            folder.mkdir(parents=True, exist_ok=True)
            out = _raster(d, paths[0], folder) if d.data_type == "raster" else _vector(d, paths)
            _write(target, json.dumps(out, separators=(",", ":"), allow_nan=False).encode())
        except (RasterioError, FionaError, ProjError, ShapelyError, OSError, ValueError, KeyError, IndexError) as e:
            raise HTTPException(422, "This dataset's file can't be drawn on the map.") from e
    return json.loads(target.read_text(encoding="utf-8"))


def picture(d: Dataset) -> Path:
    if describe(d)["kind"] != "raster":
        raise HTTPException(404, "This dataset has no picture.")
    return _folder(d) / "map.png"


def _write(path: Path, data: bytes) -> None:
    tmp = path.with_name(f"{uuid.uuid4()}.tmp")  # two visitors may draw the same dataset at once
    tmp.write_bytes(data)
    try:
        os.replace(tmp, path)
    except PermissionError:  # Windows: someone is reading the same, already finished file
        tmp.unlink(missing_ok=True)
        if not path.is_file():
            raise


# ---------- vectors ----------
def _vector(d: Dataset, paths: list[Path]) -> dict:
    crs = f"EPSG:{d.metadata_['referenceSystem']['code']}"
    if d.format in ("CSV", "XLSX"):
        shapes, total = _points(d, paths[0])
    else:
        shapes, total, crs = _features(d.format, paths, crs)
    if not shapes:
        raise ValueError("nothing to draw")
    to_wgs84 = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    geoms = shapely.force_2d(np.array(shapes, dtype=object))
    geoms = shapely.transform(geoms, lambda xy: np.column_stack(to_wgs84.transform(xy[:, 0], xy[:, 1])))
    geoms = np.array([g for g in geoms if not g.is_empty and all(math.isfinite(v) for v in g.bounds)], dtype=object)
    if not len(geoms):
        raise ValueError("nothing to draw")
    w, s, e, n = (float(v) for v in shapely.total_bounds(geoms))
    geoms = shapely.simplify(geoms, max(e - w, n - s) / 2000)
    geoms = shapely.transform(geoms, lambda xy: np.round(xy, 6))
    return {
        "kind": "vector", "total": total, "shown": len(geoms), "bounds": [w, s, e, n],
        "geojson": {"type": "GeometryCollection", "geometries": [json.loads(g) for g in shapely.to_geojson(geoms)]},
    }


def _features(fmt: str, paths: list[Path], crs: str) -> tuple[list, int, str]:
    main = next((p for p in paths if p.suffix.lower() == ".shp"), paths[0])
    source = f"zip://{main.as_posix()}" if main.suffix.lower() == ".zip" else str(main)
    driver = {"GPKG": "GPKG", "Shapefile": "ESRI Shapefile", "GeoJSON": "GeoJSON"}[fmt]
    for layer in fiona.listlayers(source):
        with fiona.open(source, layer=layer, enabled_drivers=[driver]) as src:
            if src.schema["geometry"] == "None":
                continue
            out = []
            for f in src:
                if f.geometry is not None:
                    out.append(shape(f.geometry))
                    if len(out) == MAX_FEATURES:
                        break
            if out:
                return out, max(len(src), len(out)), src.crs_wkt or crs
    raise ValueError("no layer with shapes")


def _points(d: Dataset, path: Path) -> tuple[list, int]:
    lat, lon = d.technical["latitudeColumn"], d.technical["longitudeColumn"]
    out, total = [], 0
    with path.open(encoding="utf-8-sig", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            try:
                x, y = float(row[lon]), float(row[lat])
            except (TypeError, ValueError):
                continue
            if math.isfinite(x) and math.isfinite(y):
                total += 1
                if len(out) < MAX_FEATURES:
                    out.append(shapely.Point(x, y))
    return out, total


# ---------- rasters ----------
def _raster(d: Dataset, path: Path, folder: Path) -> dict:
    with rasterio.open(path, driver="GPKG" if d.format == "GPKG" else "GTiff") as src:
        crs = src.crs or CRS.from_epsg(int(d.metadata_["referenceSystem"]["code"]))
        # Web Mercator, like the map, so the picture lines up with the background everywhere
        transform, w, h = calculate_default_transform(crs, "EPSG:3857", src.width, src.height, *src.bounds)
        shrink = max(1, max(w, h) / MAX_PIXELS)
        width, height = max(1, round(w / shrink)), max(1, round(h / shrink))
        transform = transform * transform.scale(w / width, h / height)
        add_alpha = src.nodata is None and ColorInterp.alpha not in src.colorinterp  # marks what lies outside the raster
        with WarpedVRT(src, src_crs=crs, crs="EPSG:3857", transform=transform, width=width, height=height, add_alpha=add_alpha) as vrt:
            interp = list(vrt.colorinterp)
            data = [i + 1 for i, c in enumerate(interp) if c != ColorInterp.alpha]
            rgb = (ColorInterp.red, ColorInterp.green, ColorInterp.blue)
            if all(c in interp for c in rgb):
                bands = [interp.index(c) + 1 for c in rgb]
            else:
                bands = data[:3] if len(data) >= 3 else data[:1]
            pixels = vrt.read(bands).astype(float)
            visible = np.all([vrt.read_masks(b) > 0 for b in bands], axis=0) & np.isfinite(pixels).all(axis=0)
            try:
                colours = src.colormap(bands[0]) if len(bands) == 1 else None
            except ValueError:
                colours = None
    if not visible.any():
        raise ValueError("no pixels with data")

    out: dict = {"kind": "raster"}
    if colours:  # classes with their own colours
        table = np.zeros((max(colours) + 1, 3))
        for value, colour in colours.items():
            table[value] = colour[:3]
        image = table[np.where(visible, np.clip(pixels[0], 0, len(table) - 1), 0).astype(int)].transpose(2, 0, 1)
    else:
        ranges = [np.percentile(p[visible], (2, 98)) for p in pixels]
        scaled = [np.clip((np.where(visible, p, lo) - lo) / ((hi - lo) or 1), 0, 1) for p, (lo, hi) in zip(pixels, ranges)]
        if len(scaled) == 3:
            image = np.array(scaled) * 255
        else:
            stops = np.linspace(0, 1, len(RAMP))
            image = np.array([np.interp(scaled[0], stops, RAMP[:, c]) for c in range(3)])
            out |= {"min": float(ranges[0][0]), "max": float(ranges[0][1])}

    rgba = np.concatenate([image, visible[None] * 255]).round().astype("uint8")
    with MemoryFile() as mem:
        with mem.open(driver="PNG", width=width, height=height, count=4, dtype="uint8") as png:
            png.write(rgba)
        _write(folder / "map.png", mem.read())
    to_wgs84 = Transformer.from_crs("EPSG:3857", "EPSG:4326", always_xy=True)
    west, south, east, north = array_bounds(height, width, transform)
    (west, south), (east, north) = to_wgs84.transform(west, south), to_wgs84.transform(east, north)
    return {**out, "bounds": [west, south, east, north], "url": f"/api/datasets/{d.id}/map.png"}
