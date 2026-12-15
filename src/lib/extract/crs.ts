import proj4 from 'proj4';
import type { BoundingBox } from '../../types/iso19115';

/** CRSs commonly used for Kenyan data. Extend as the datahub CRS register grows. */
const DEFS: Record<string, string> = {
  'EPSG:4210': '+proj=longlat +ellps=clrk80 +towgs84=-160,-6,-302,0,0,0,0 +no_defs',
  'EPSG:21036': '+proj=utm +zone=36 +south +ellps=clrk80 +towgs84=-160,-6,-302,0,0,0,0 +units=m +no_defs',
  'EPSG:21037': '+proj=utm +zone=37 +south +ellps=clrk80 +towgs84=-160,-6,-302,0,0,0,0 +units=m +no_defs',
  'EPSG:32636': '+proj=utm +zone=36 +datum=WGS84 +units=m +no_defs',
  'EPSG:32637': '+proj=utm +zone=37 +datum=WGS84 +units=m +no_defs',
  'EPSG:32736': '+proj=utm +zone=36 +south +datum=WGS84 +units=m +no_defs',
  'EPSG:32737': '+proj=utm +zone=37 +south +datum=WGS84 +units=m +no_defs',
};
Object.entries(DEFS).forEach(([k, v]) => proj4.defs(k, v));

export const COMMON_CRS = [
  { code: '4326', label: 'EPSG:4326 — WGS 84 (geographic)' },
  { code: '3857', label: 'EPSG:3857 — WGS 84 / Pseudo-Mercator' },
  { code: '4210', label: 'EPSG:4210 — Arc 1960 (geographic)' },
  { code: '21036', label: 'EPSG:21036 — Arc 1960 / UTM zone 36S' },
  { code: '21037', label: 'EPSG:21037 — Arc 1960 / UTM zone 37S' },
  { code: '32636', label: 'EPSG:32636 — WGS 84 / UTM zone 36N' },
  { code: '32637', label: 'EPSG:32637 — WGS 84 / UTM zone 37N' },
  { code: '32736', label: 'EPSG:32736 — WGS 84 / UTM zone 36S' },
  { code: '32737', label: 'EPSG:32737 — WGS 84 / UTM zone 37S' },
];

export const isKnownEpsg = (code: string) => !!proj4.defs(`EPSG:${code}`);

/** Best-effort EPSG lookup from an ESRI/OGC WKT string (.prj, gpkg). */
export function epsgFromWkt(wkt: string): string | undefined {
  const auth = wkt.match(/AUTHORITY\["EPSG",\s*"?(\d+)"?\]\s*\]\s*$/i) ?? wkt.match(/ID\["EPSG",\s*(\d+)\]\s*\]\s*$/i);
  if (auth) return auth[1];
  const w = wkt.replace(/\s+/g, '').toUpperCase();
  const utm = w.match(/PROJCS\["(WGS_?1984|ARC_?1960)_UTM_ZONE_(\d+)([NS])/);
  if (utm) {
    const zone = Number(utm[2]);
    if (utm[1].startsWith('ARC')) return utm[3] === 'S' ? String(21000 + zone) : undefined;
    return String((utm[3] === 'S' ? 32700 : 32600) + zone);
  }
  if (w.includes('PSEUDO') && w.includes('MERCATOR')) return '3857';
  if (!w.startsWith('PROJCS') && w.includes('WGS_1984')) return '4326';
  if (!w.startsWith('PROJCS') && w.includes('ARC_1960')) return '4210';
  return undefined;
}

/** Reproject a bbox to WGS 84 by densifying its edges. `src` is "EPSG:xxxx" or WKT. */
export function bboxToWgs84(minX: number, minY: number, maxX: number, maxY: number, src: string): BoundingBox {
  if (src === 'EPSG:4326') {
    return { westBoundLongitude: minX, southBoundLatitude: minY, eastBoundLongitude: maxX, northBoundLatitude: maxY };
  }
  const tr = proj4(src, 'EPSG:4326');
  const xs: number[] = [];
  const ys: number[] = [];
  const N = 8;
  for (let i = 0; i <= N; i++) {
    const fx = minX + ((maxX - minX) * i) / N;
    const fy = minY + ((maxY - minY) * i) / N;
    for (const [x, y] of [[fx, minY], [fx, maxY], [minX, fy], [maxX, fy]]) {
      const [lon, lat] = tr.forward([x, y]);
      xs.push(lon);
      ys.push(lat);
    }
  }
  return {
    westBoundLongitude: Math.min(...xs), southBoundLatitude: Math.min(...ys),
    eastBoundLongitude: Math.max(...xs), northBoundLatitude: Math.max(...ys),
  };
}

/** Heuristic: do these coordinates look like geographic degrees? */
export const looksGeographic = (minX: number, minY: number, maxX: number, maxY: number) =>
  minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90;
