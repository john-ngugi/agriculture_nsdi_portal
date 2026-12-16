/**
 * CSV → point dataset. The user picks the latitude / longitude (or easting /
 * northing) columns and which other columns to keep; kept columns become
 * feature attributes, described in the record's attribute schema.
 *
 * Only the coordinate and kept columns are uploaded (see keptColumnsFile).
 */
import Papa from 'papaparse';
import type { BoundingBox } from '../../types/iso19115';
import { KENYA_BBOX } from '../kenya';
import { bboxToWgs84, isKnownEpsg } from './crs';
import proj4 from 'proj4';
import type { ExtractResult } from './index';

export type AttributeType = 'integer' | 'real' | 'boolean' | 'date' | 'text';

export interface CsvTable {
  fields: string[];
  rows: Record<string, string>[];
  delimiter: string;
  truncated: boolean;
  /** Worksheet name when the table came from an Excel workbook */
  sheet?: string;
}

export interface CsvMapping {
  lat: string;
  lon: string;
  /** EPSG code of the coordinate columns */
  epsg: string;
  /** Non-coordinate columns to keep as attributes */
  keep: string[];
}

export interface CsvAttribute {
  name: string;
  type: AttributeType;
  /** Share of rows with a value */
  filled: number;
}

export interface CsvAnalysis {
  valid: number;
  invalid: number;
  outsideKenya: number;
  bbox?: BoundingBox;
  /** Sample of valid points [lat, lon] for the map preview */
  sample: [number, number][];
  attributes: CsvAttribute[];
  /** First few invalid row numbers (1-based, excluding header) */
  invalidRows: number[];
  swapSuspected: boolean;
}

const MAX_ROWS = 500_000;
const SAMPLE_POINTS = 1500;

export function parseCsv(file: File): Promise<CsvTable> {
  return new Promise((resolve, reject) => {
    const rows: Record<string, string>[] = [];
    let truncated = false;
    // In streaming (step) mode the header/delimiter arrive with each row, not in `complete`
    let fields: string[] = [];
    let delimiter = ',';
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim(),
      step: (res, parser) => {
        if (!fields.length) {
          fields = (res.meta.fields ?? []).filter(Boolean);
          delimiter = res.meta.delimiter;
        }
        if (rows.length >= MAX_ROWS) {
          truncated = true;
          parser.abort();
          return;
        }
        rows.push(res.data);
      },
      complete: () => {
        if (fields.length < 2) return reject(new Error('CSV needs a header row with at least two columns.'));
        if (!rows.length) return reject(new Error('CSV has a header but no data rows.'));
        resolve({ fields, rows, delimiter, truncated });
      },
      error: (err) => reject(new Error(`Could not read CSV: ${err.message}`)),
    });
  });
}

const LAT_NAMES = ['lat', 'latitude', 'y', 'lat_dd', 'gps_latitude', 'northing', 'decimallatitude', '_gps_latitude', 'ycoord'];
const LON_NAMES = ['lon', 'lng', 'long', 'longitude', 'x', 'lon_dd', 'gps_longitude', 'easting', 'decimallongitude', '_gps_longitude', 'xcoord'];

/** Guess coordinate columns from common header names (KoBo/ODK, GPS exports, GIS tools). */
export function guessMapping(fields: string[]): Partial<CsvMapping> {
  const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, '_');
  const find = (names: string[]) =>
    fields.find((f) => names.includes(norm(f))) ?? fields.find((f) => names.some((n) => n.length > 2 && norm(f).endsWith(n)));
  const lat = find(LAT_NAMES);
  const lon = find(LON_NAMES);
  const projected = !!lat && /northing|^y$/i.test(lat);
  return { lat, lon, epsg: projected ? '21037' : '4326' };
}

const num = (v: string | undefined) => {
  if (v == null) return NaN;
  const t = v.trim();
  if (!t) return NaN;
  return Number(t.replace(/\s/g, ''));
};

export function inferType(values: string[]): AttributeType {
  const vals = values.map((v) => v?.trim()).filter(Boolean).slice(0, 1000);
  if (!vals.length) return 'text';
  if (vals.every((v) => /^-?\d+$/.test(v))) return 'integer';
  if (vals.every((v) => /^-?\d*\.?\d+(e[-+]?\d+)?$/i.test(v))) return 'real';
  if (vals.every((v) => /^(true|false|yes|no|0|1)$/i.test(v))) return 'boolean';
  if (vals.every((v) => /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?/.test(v) && !isNaN(Date.parse(v)))) return 'date';
  return 'text';
}

export function analyseCsv(t: CsvTable, m: CsvMapping): CsvAnalysis {
  const geographic = m.epsg === '4326';
  const tr = !geographic && isKnownEpsg(m.epsg) ? proj4(`EPSG:${m.epsg}`, 'EPSG:4326') : null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let valid = 0, invalid = 0, outside = 0, latOver90 = 0;
  const invalidRows: number[] = [];
  const sample: [number, number][] = [];
  const every = Math.max(1, Math.floor(t.rows.length / SAMPLE_POINTS));

  t.rows.forEach((row, i) => {
    let x = num(row[m.lon]);
    let y = num(row[m.lat]);
    let ok = Number.isFinite(x) && Number.isFinite(y);
    if (ok && geographic) {
      if (Math.abs(y) > 90 && Math.abs(x) <= 90) latOver90++;
      ok = Math.abs(x) <= 180 && Math.abs(y) <= 90 && !(x === 0 && y === 0);
    } else if (ok && tr) {
      [x, y] = tr.forward([x, y]);
      ok = Number.isFinite(x) && Number.isFinite(y);
    } else if (ok && !tr) {
      ok = false; // unknown projected CRS — can't place it
    }
    if (!ok) {
      invalid++;
      if (invalidRows.length < 5) invalidRows.push(i + 1);
      return;
    }
    valid++;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (x < KENYA_BBOX.west || x > KENYA_BBOX.east || y < KENYA_BBOX.south || y > KENYA_BBOX.north) outside++;
    if (i % every === 0 && sample.length < SAMPLE_POINTS) sample.push([y, x]);
  });

  // pad a single point / line of points so the extent has area
  const pad = (a: number, b: number) => (a === b ? 0.0005 : 0);
  const bbox = valid
    ? bboxToWgs84(minX - pad(minX, maxX), minY - pad(minY, maxY), maxX + pad(minX, maxX), maxY + pad(minY, maxY), 'EPSG:4326')
    : undefined;

  const attributes = m.keep.map((name) => {
    const values = t.rows.map((r) => r[name] ?? '');
    return {
      name,
      type: inferType(values),
      filled: values.filter((v) => v.trim() !== '').length / Math.max(1, values.length),
    };
  });

  return {
    valid, invalid, outsideKenya: outside, bbox, sample, attributes, invalidRows,
    swapSuspected: geographic && latOver90 > t.rows.length / 2,
  };
}

/**
 * The table as it is uploaded: coordinates plus the kept columns. Columns the user left out
 * (phone numbers, names…) never leave the browser.
 */
export async function keptColumnsFile(file: File, t: CsvTable, m: CsvMapping): Promise<File> {
  const columns = [m.lat, m.lon, ...m.keep];
  const line = (row: Record<string, string>) => columns.map((c) => row[c] ?? '');
  const parts: string[] = [Papa.unparse([columns])];
  if (!t.truncated) {
    parts.push(Papa.unparse(t.rows.map(line)));
  } else {
    // Only the first rows are in memory; go through the whole file again
    await new Promise<void>((resolve, reject) => {
      Papa.parse<Record<string, string>>(file, {
        header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim(),
        chunk: (res) => { if (res.data.length) parts.push(Papa.unparse(res.data.map(line))); },
        complete: () => resolve(),
        error: (err) => reject(new Error(`Could not read CSV: ${err.message}`)),
      });
    });
  }
  return new File([parts.join('\r\n'), '\r\n'], file.name.replace(/\.[^.]+$/, '') + '.csv', { type: 'text/csv' });
}

export function csvExtractResult(file: File, t: CsvTable, m: CsvMapping, a: CsvAnalysis): ExtractResult {
  const warnings: string[] = [];
  if (t.truncated) warnings.push(`Only the first ${MAX_ROWS.toLocaleString()} rows were inspected in the browser.`);
  if (a.invalid) warnings.push(`${a.invalid.toLocaleString()} row(s) have missing or invalid coordinates (e.g. rows ${a.invalidRows.join(', ')}) and will be skipped.`);
  if (a.outsideKenya) warnings.push(`${a.outsideKenya.toLocaleString()} point(s) fall outside Kenya — check the column selection or CRS.`);
  return {
    format: t.sheet !== undefined ? 'XLSX' : 'CSV',
    fileName: file.name,
    size: file.size,
    epsg: m.epsg,
    bbox: a.bbox,
    spatialRepresentationType: 'vector',
    technical: {
      features: a.valid,
      geometry: 'Point',
      fields: m.keep.length,
      ...(t.sheet !== undefined ? { sheet: t.sheet } : {}),
      latitudeColumn: m.lat,
      longitudeColumn: m.lon,
      ...(a.invalid ? { skippedRows: a.invalid } : {}),
    },
    warnings,
    suggestedTitle: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
  };
}
