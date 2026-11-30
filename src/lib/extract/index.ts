/**
 * Client-side metadata harvesting. Reads headers only where possible so large
 * rasters are not loaded into memory. Results pre-fill the ISO 19115 form; the
 * user always confirms them.
 */
import type { BoundingBox, DataFormat, SpatialRepresentationType } from '../../types/iso19115';
import { bboxToWgs84, epsgFromWkt, isKnownEpsg, looksGeographic } from './crs';

export interface ExtractResult {
  format: DataFormat;
  fileName: string;
  size: number;
  bbox?: BoundingBox;
  epsg?: string;
  spatialRepresentationType: SpatialRepresentationType;
  resolution?: number;
  technical: Record<string, string | number>;
  warnings: string[];
  suggestedTitle: string;
}

const ext = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase();
const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const titleFrom = (name: string) =>
  stem(name).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();

export const ACCEPTED_EXTENSIONS = ['.gpkg', '.tif', '.tiff', '.shp', '.shx', '.dbf', '.prj', '.cpg', '.zip', '.geojson', '.json', '.csv', '.txt', '.xlsx'];

export function detectFormat(files: File[]): DataFormat | undefined {
  const exts = files.map((f) => ext(f.name));
  if (exts.includes('.gpkg')) return 'GPKG';
  if (exts.includes('.tif') || exts.includes('.tiff')) return 'GeoTIFF';
  if (exts.includes('.shp') || exts.includes('.zip')) return 'Shapefile';
  if (exts.includes('.geojson') || exts.includes('.json')) return 'GeoJSON';
  if (exts.includes('.csv') || exts.includes('.txt')) return 'CSV';
  if (exts.includes('.xlsx')) return 'XLSX';
  return undefined;
}

/** Validate a selection before extraction; returns an error message or undefined. */
export function validateSelection(files: File[]): string | undefined {
  if (!files.length) return 'Select a file to upload.';
  const bad = files.find((f) => !ACCEPTED_EXTENSIONS.includes(ext(f.name)));
  if (bad) return `"${bad.name}" is not a supported format. Use GeoPackage, GeoTIFF, Shapefile (.zip or .shp/.shx/.dbf/.prj), GeoJSON, or a CSV / Excel (.xlsx) table with coordinates.`;
  const fmt = detectFormat(files);
  if (!fmt) return 'Could not determine the data format.';
  if (fmt === 'Shapefile' && !files.some((f) => ext(f.name) === '.zip')) {
    const missing = ['.shp', '.shx', '.dbf'].filter((e) => !files.some((f) => ext(f.name) === e));
    if (missing.length) return `Shapefile is missing required component(s): ${missing.join(', ')}. Select all parts together or upload a .zip.`;
  } else if (fmt !== 'Shapefile' && files.length > 1) {
    return 'Upload one dataset at a time (multiple files are only allowed for Shapefile components).';
  }
  return undefined;
}

export async function extractMetadata(files: File[]): Promise<ExtractResult> {
  const fmt = detectFormat(files)!;
  switch (fmt) {
    case 'GeoJSON':
      return extractGeoJSON(files[0]);
    case 'GeoTIFF':
      return extractGeoTIFF(files[0]);
    case 'GPKG':
      return extractGpkg(files[0]);
    case 'Shapefile':
      return extractShapefile(files);
    case 'CSV':
    case 'XLSX':
      throw new Error('Tables need a coordinate column mapping — use lib/extract/csv.ts / xlsx.ts.');
  }
}

function finishBbox(
  minX: number, minY: number, maxX: number, maxY: number, epsg: string | undefined, wkt: string | undefined, warnings: string[],
): BoundingBox | undefined {
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) {
    warnings.push('No valid extent found — enter the bounding box manually.');
    return undefined;
  }
  try {
    if (epsg && isKnownEpsg(epsg)) return bboxToWgs84(minX, minY, maxX, maxY, `EPSG:${epsg}`);
    if (wkt) return bboxToWgs84(minX, minY, maxX, maxY, wkt);
  } catch {
    /* fall through */
  }
  if (looksGeographic(minX, minY, maxX, maxY)) {
    warnings.push('Coordinate reference system not recognised; extent assumed to be WGS 84 degrees.');
    return bboxToWgs84(minX, minY, maxX, maxY, 'EPSG:4326');
  }
  warnings.push(`Could not reproject extent from EPSG:${epsg ?? 'unknown'} — enter the bounding box manually.`);
  return undefined;
}

// ---------------- GeoJSON ----------------
async function extractGeoJSON(file: File): Promise<ExtractResult> {
  const warnings: string[] = [];
  const json = JSON.parse(await file.text());
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const geomTypes = new Set<string>();
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as number[];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  const visitGeom = (g: { type: string; coordinates?: unknown; geometries?: unknown[] } | null) => {
    if (!g) return;
    geomTypes.add(g.type);
    if (g.type === 'GeometryCollection') (g.geometries as typeof g[]).forEach(visitGeom);
    else walk(g.coordinates);
  };
  let features = 0;
  if (json.type === 'FeatureCollection') {
    features = json.features.length;
    json.features.forEach((f: { geometry: Parameters<typeof visitGeom>[0] }) => visitGeom(f.geometry));
  } else if (json.type === 'Feature') {
    features = 1;
    visitGeom(json.geometry);
  } else if (json.type) {
    visitGeom(json);
  } else {
    throw new Error('File is not valid GeoJSON (missing "type").');
  }
  const crsName: string | undefined = json.crs?.properties?.name;
  const epsg = crsName ? (crsName.match(/(\d{4,5})$/)?.[1] ?? '4326') : '4326';
  if (crsName && epsg !== '4326') warnings.push(`Legacy "crs" member found (${crsName}). RFC 7946 GeoJSON should be WGS 84.`);
  const props = json.features?.[0]?.properties;
  return {
    format: 'GeoJSON', fileName: file.name, size: file.size, epsg: epsg === '84' ? '4326' : epsg,
    bbox: finishBbox(minX, minY, maxX, maxY, epsg, undefined, warnings),
    spatialRepresentationType: 'vector',
    technical: { features, geometry: [...geomTypes].join(', ') || 'none', ...(props ? { fields: Object.keys(props).length } : {}) },
    warnings, suggestedTitle: titleFrom(file.name),
  };
}

// ---------------- GeoTIFF ----------------
async function extractGeoTIFF(file: File): Promise<ExtractResult> {
  const warnings: string[] = [];
  const { fromBlob } = await import('geotiff');
  const tiff = await fromBlob(file);
  const img = await tiff.getImage();
  const keys = (img.getGeoKeys() ?? {}) as Record<string, number>;
  const code = keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey;
  const epsg = code && code !== 32767 ? String(code) : undefined;
  let bbox: BoundingBox | undefined;
  let resolution: number | undefined;
  try {
    const [minX, minY, maxX, maxY] = img.getBoundingBox();
    bbox = finishBbox(minX, minY, maxX, maxY, epsg, undefined, warnings);
    const [rx] = img.getResolution();
    resolution = keys.ProjectedCSTypeGeoKey ? Math.abs(rx) : Math.abs(rx) * 111_320; // deg → m at equator
  } catch {
    warnings.push('TIFF has no georeferencing (not a GeoTIFF?) — enter extent manually.');
  }
  const bits = img.getBitsPerSample();
  const fmt = img.getSampleFormat?.() ?? 1;
  const kind = fmt === 3 ? 'Float' : fmt === 2 ? 'Int' : 'UInt';
  return {
    format: 'GeoTIFF', fileName: file.name, size: file.size, epsg, bbox,
    spatialRepresentationType: 'grid',
    resolution: resolution ? Number(resolution.toFixed(3)) : undefined,
    technical: {
      width: img.getWidth(), height: img.getHeight(), bands: img.getSamplesPerPixel(),
      dataType: bits === 8 && kind === 'UInt' ? 'Byte' : `${kind}${bits}`,
      ...(img.getGDALNoData() !== null ? { noData: img.getGDALNoData() as number } : {}),
    },
    warnings, suggestedTitle: titleFrom(file.name),
  };
}

// ---------------- GeoPackage ----------------
const GPKG_MAX = 600 * 1024 * 1024;
async function extractGpkg(file: File): Promise<ExtractResult> {
  const warnings: string[] = [];
  const head = new Uint8Array(await file.slice(0, 72).arrayBuffer());
  const magic = new TextDecoder().decode(head.slice(0, 15));
  if (magic !== 'SQLite format 3') throw new Error('File is not a SQLite / GeoPackage database.');
  const appId = new DataView(head.buffer).getUint32(68);
  if (appId !== 0x47504b47 && appId !== 0x47503130) warnings.push('SQLite application_id is not "GPKG" — file may not be a conformant GeoPackage.');
  const base: ExtractResult = {
    format: 'GPKG', fileName: file.name, size: file.size, spatialRepresentationType: 'vector',
    technical: {}, warnings, suggestedTitle: titleFrom(file.name),
  };
  if (file.size > GPKG_MAX) {
    warnings.push('GeoPackage is too large to inspect in the browser; the server will harvest the extent. Enter it manually for now.');
    return base;
  }
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm.wasm?url'),
  ]);
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
  try {
    const rows = db.exec(
      `SELECT c.table_name, c.data_type, c.min_x, c.min_y, c.max_x, c.max_y, c.srs_id, s.organization, s.organization_coordsys_id, s.definition
       FROM gpkg_contents c LEFT JOIN gpkg_spatial_ref_sys s ON s.srs_id = c.srs_id`,
    )[0]?.values ?? [];
    if (!rows.length) throw new Error('GeoPackage has no layers in gpkg_contents.');
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let epsg: string | undefined;
    let wkt: string | undefined;
    let features = 0;
    const types = new Set<string>();
    for (const [table, dataType, x0, y0, x1, y1, , org, orgId, def] of rows) {
      types.add(String(dataType));
      if (x0 != null) {
        minX = Math.min(minX, Number(x0)); minY = Math.min(minY, Number(y0));
        maxX = Math.max(maxX, Number(x1)); maxY = Math.max(maxY, Number(y1));
      }
      if (!epsg && String(org).toUpperCase() === 'EPSG') epsg = String(orgId);
      if (!wkt && def && def !== 'undefined') wkt = String(def);
      if (dataType === 'features') {
        try {
          features += Number(db.exec(`SELECT COUNT(*) FROM "${String(table).replace(/"/g, '""')}"`)[0].values[0][0]);
        } catch { /* ignore */ }
      }
    }
    if (!Number.isFinite(minX)) warnings.push('Layer extents are not populated in gpkg_contents.');
    epsg ??= wkt ? epsgFromWkt(wkt) : undefined;
    return {
      ...base,
      epsg,
      bbox: finishBbox(minX, minY, maxX, maxY, epsg, wkt, warnings),
      spatialRepresentationType: types.has('tiles') || types.has('2d-gridded-coverage') ? 'grid' : 'vector',
      technical: { layers: rows.length, layerTypes: [...types].join(', '), ...(features ? { features } : {}) },
    };
  } finally {
    db.close();
  }
}

// ---------------- Shapefile ----------------
const SHAPE_TYPES: Record<number, string> = {
  0: 'Null', 1: 'Point', 3: 'PolyLine', 5: 'Polygon', 8: 'MultiPoint',
  11: 'PointZ', 13: 'PolyLineZ', 15: 'PolygonZ', 18: 'MultiPointZ',
  21: 'PointM', 23: 'PolyLineM', 25: 'PolygonM', 28: 'MultiPointM', 31: 'MultiPatch',
};

async function extractShapefile(files: File[]): Promise<ExtractResult> {
  const warnings: string[] = [];
  let parts: Record<string, Uint8Array> = {};
  let name: string;
  let size: number;
  const zip = files.find((f) => ext(f.name) === '.zip');
  if (zip) {
    const { unzipSync } = await import('fflate');
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()), {
      filter: (f) => /\.(shp|shx|dbf|prj|cpg)$/i.test(f.name),
    });
    const shpNames = Object.keys(entries).filter((n) => /\.shp$/i.test(n));
    if (!shpNames.length) throw new Error('ZIP archive does not contain a .shp file.');
    if (shpNames.length > 1) warnings.push(`ZIP contains ${shpNames.length} shapefiles; metadata harvested from "${shpNames[0]}".`);
    const base = shpNames[0].replace(/\.shp$/i, '');
    for (const [n, data] of Object.entries(entries)) if (n.startsWith(base + '.')) parts[ext(n)] = data;
    name = zip.name;
    size = zip.size;
  } else {
    parts = Object.fromEntries(
      await Promise.all(files.map(async (f) => [ext(f.name), new Uint8Array(await f.arrayBuffer())] as const)),
    );
    name = files.find((f) => ext(f.name) === '.shp')!.name;
    size = files.reduce((s, f) => s + f.size, 0);
  }
  for (const req of ['.shp', '.shx', '.dbf']) if (!parts[req]) throw new Error(`Shapefile is missing ${req}.`);

  const shp = new DataView(parts['.shp'].buffer, parts['.shp'].byteOffset, parts['.shp'].byteLength);
  if (shp.getInt32(0, false) !== 9994) throw new Error('Invalid .shp header (file code is not 9994).');
  const shapeType = SHAPE_TYPES[shp.getInt32(32, true)] ?? 'Unknown';
  const [minX, minY, maxX, maxY] = [36, 44, 52, 60].map((o) => shp.getFloat64(o, true));

  const dbf = new DataView(parts['.dbf'].buffer, parts['.dbf'].byteOffset, parts['.dbf'].byteLength);
  const records = dbf.getUint32(4, true);
  const fields = Math.floor((dbf.getUint16(8, true) - 33) / 32);

  let wkt: string | undefined;
  let epsg: string | undefined;
  if (parts['.prj']) {
    wkt = new TextDecoder().decode(parts['.prj']).trim();
    epsg = epsgFromWkt(wkt);
  } else {
    warnings.push('No .prj file — the coordinate reference system is unknown.');
  }
  return {
    format: 'Shapefile', fileName: name, size, epsg,
    bbox: finishBbox(minX, minY, maxX, maxY, epsg, wkt, warnings),
    spatialRepresentationType: 'vector',
    technical: { features: records, geometry: shapeType, fields },
    warnings, suggestedTitle: titleFrom(name),
  };
}
