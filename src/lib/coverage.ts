import type { BoundingBox, DatasetRecord } from '../types/iso19115';
import { COUNTIES, KENYA_BBOX, KENYA_OUTLINE } from './kenya';

function pointInRing(lon: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const inBox = (lon: number, lat: number, b: BoundingBox) =>
  lon >= b.westBoundLongitude && lon <= b.eastBoundLongitude &&
  lat >= b.southBoundLatitude && lat <= b.northBoundLatitude;

/** 0.05° sample grid of points inside Kenya (≈ 5.5 km), computed once */
const STEP = 0.05;
const COLS = Math.ceil((KENYA_BBOX.east - KENYA_BBOX.west) / STEP);
const ROWS = Math.ceil((KENYA_BBOX.north - KENYA_BBOX.south) / STEP);
/** 1 where the cell centre is inside Kenya */
const IN_KENYA: Uint8Array = (() => {
  const mask = new Uint8Array(COLS * ROWS);
  for (let c = 0; c < COLS; c++)
    for (let r = 0; r < ROWS; r++)
      if (pointInRing(KENYA_BBOX.west + (c + 0.5) * STEP, KENYA_BBOX.south + (r + 0.5) * STEP, KENYA_OUTLINE)) mask[c * ROWS + r] = 1;
  return mask;
})();
const KENYA_CELL_COUNT = IN_KENYA.reduce((s, v) => s + v, 0);

/**
 * Percentage of Kenya's land area covered by the union of dataset extents.
 * Each extent marks the grid cells whose centres it contains, so cost grows with
 * the area covered rather than cells × datasets (fast for 1,000s of records).
 */
export function kenyaCoveragePercent(datasets: DatasetRecord[]): number {
  if (!datasets.length) return 0;
  const hit = new Uint8Array(COLS * ROWS);
  for (const d of datasets) {
    const b = d.metadata.geographicExtent;
    const c0 = Math.max(0, Math.ceil((b.westBoundLongitude - KENYA_BBOX.west) / STEP - 0.5));
    const c1 = Math.min(COLS - 1, Math.floor((b.eastBoundLongitude - KENYA_BBOX.west) / STEP - 0.5));
    const r0 = Math.max(0, Math.ceil((b.southBoundLatitude - KENYA_BBOX.south) / STEP - 0.5));
    const r1 = Math.min(ROWS - 1, Math.floor((b.northBoundLatitude - KENYA_BBOX.south) / STEP - 0.5));
    for (let c = c0; c <= c1; c++) hit.fill(1, c * ROWS + r0, c * ROWS + r1 + 1);
  }
  let covered = 0;
  for (let i = 0; i < hit.length; i++) if (hit[i] & IN_KENYA[i]) covered++;
  return (covered / KENYA_CELL_COUNT) * 100;
}

export interface DensityCell {
  west: number;
  south: number;
  east: number;
  north: number;
  count: number;
}

/**
 * Aggregate dataset extents into a grid over Kenya: each cell holds how many
 * datasets cover it. Readable at any catalogue size, unlike raw footprints.
 */
export function densityGrid(datasets: DatasetRecord[], step = 0.25): DensityCell[] {
  const boxes = datasets.map((d) => d.metadata.geographicExtent);
  const cells: DensityCell[] = [];
  for (let w = KENYA_BBOX.west; w < KENYA_BBOX.east; w += step)
    for (let s = KENYA_BBOX.south; s < KENYA_BBOX.north; s += step) {
      const cx = w + step / 2;
      const cy = s + step / 2;
      if (!pointInRing(cx, cy, KENYA_OUTLINE)) continue;
      let count = 0;
      for (const b of boxes) if (inBox(cx, cy, b)) count++;
      cells.push({ west: w, south: s, east: w + step, north: s + step, count });
    }
  return cells;
}

/** Number of datasets whose extent covers each county (centroid test). */
export function countyCoverage(datasets: DatasetRecord[]) {
  return COUNTIES.map((c) => ({
    ...c,
    datasets: datasets.filter((d) => inBox(c.lon, c.lat, d.metadata.geographicExtent)).length,
  }));
}

/** Counties intersecting a single extent — used to suggest a geographic description. */
export function countiesInExtent(b: BoundingBox): string[] {
  return COUNTIES.filter((c) => inBox(c.lon, c.lat, b)).map((c) => c.name);
}

/** Nearest county centroid to the centre of an extent (for small extents containing no centroid). */
export function nearestCounty(b: BoundingBox): string {
  const lon = (b.westBoundLongitude + b.eastBoundLongitude) / 2;
  const lat = (b.southBoundLatitude + b.northBoundLatitude) / 2;
  return COUNTIES.reduce((best, c) =>
    Math.hypot(c.lon - lon, c.lat - lat) < Math.hypot(best.lon - lon, best.lat - lat) ? c : best,
  ).name;
}

/** Approximate area in km² of a WGS84 bbox. */
export function bboxAreaKm2(b: BoundingBox): number {
  const R = 6371;
  const toRad = Math.PI / 180;
  return (
    R * R * Math.abs(b.eastBoundLongitude - b.westBoundLongitude) * toRad *
    Math.abs(Math.sin(b.northBoundLatitude * toRad) - Math.sin(b.southBoundLatitude * toRad))
  );
}
