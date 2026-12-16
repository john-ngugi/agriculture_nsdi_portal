/** The stored data of datasets, simplified by the server for drawing (backend/app/mapdata.py). */
import { useEffect, useMemo, useState } from 'react';
import type { GeometryCollection } from 'geojson';
import type { DatasetRecord } from '../types/iso19115';
import { api } from './http';

/** west, south, east, north */
type Bounds = [number, number, number, number];
export type MapData =
  | { kind: 'vector'; bounds: Bounds; total: number; shown: number; geojson: GeometryCollection }
  /** min and max are the values at the ends of the colour scale (single-band rasters) */
  | { kind: 'raster'; bounds: Bounds; url: string; min?: number; max?: number };

/** At most this many datasets are drawn with their actual data at once */
export const DATA_LIMIT = 25;

// Stored files never change, so each is fetched once. Failed ones can be tried again later.
const cache = new Map<string, Promise<MapData>>();
function fetchMapData(id: string): Promise<MapData> {
  let p = cache.get(id);
  if (!p) {
    p = api<MapData>(`/datasets/${id}/map`);
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}

/** Map data per dataset id; `null` = could not be drawn, missing = still loading or not drawn. */
export function useMapData(datasets: DatasetRecord[], enabled: boolean): Map<string, MapData | null> {
  const ids = useMemo(
    () => (enabled ? datasets.filter((d) => d.hasFile).slice(0, DATA_LIMIT).map((d) => d.id).join() : ''),
    [datasets, enabled],
  );
  const [loaded, setLoaded] = useState<Map<string, MapData | null>>(new Map());
  useEffect(() => {
    let active = true;
    setLoaded(new Map());
    if (ids) {
      ids.split(',').forEach((id) => {
        const put = (v: MapData | null) => active && setLoaded((m) => new Map(m).set(id, v));
        fetchMapData(id).then(put, () => put(null));
      });
    }
    return () => {
      active = false;
    };
  }, [ids]);
  return loaded;
}
