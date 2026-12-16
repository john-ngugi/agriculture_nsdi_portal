import { useEffect, useMemo } from 'react';
import { CircleMarker, GeoJSON, ImageOverlay, MapContainer, Pane, Polygon, Popup, Rectangle, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { circleMarker, type LatLngBoundsExpression } from 'leaflet';
import { Link } from 'react-router-dom';
import { useMapData, type MapData } from '../db/mapData';
import type { BoundingBox, DatasetRecord } from '../types/iso19115';
import { KENYA_BBOX, KENYA_OUTLINE } from '../lib/kenya';
import { densityGrid } from '../lib/coverage';
import { formatBytes, formatNumber } from '../lib/format';
import { DATA_TYPE_LABEL, PROTOCOLS_FOR, SERVICES, dataTypeOf, type DataType } from '../lib/services';
import { useThemeMode, type ThemeMode } from '../theme';

/** Carbon categorical palette (white / g100 variants), one color per data type */
export const TYPE_COLORS: Record<ThemeMode, Record<DataType, string>> = {
  light: { raster: '#6929c4', vector: '#005d5d' },
  dark: { raster: '#a56eff', vector: '#08bdba' },
};
export const useTypeColors = () => TYPE_COLORS[useThemeMode().mode];

/** Carbon sequential blue scale for the density grid (low → high) */
const DENSITY_BINS = [
  { min: 1, color: '#d0e2ff' },
  { min: 2, color: '#a6c8ff' },
  { min: 4, color: '#78a9ff' },
  { min: 8, color: '#4589ff' },
  { min: 16, color: '#0f62fe' },
  { min: 32, color: '#0043ce' },
  { min: 64, color: '#002d9c' },
];
/** Footprints are drawn individually up to this many datasets; beyond it "auto" shows the density grid */
export const FOOTPRINT_LIMIT = 150;

const toBounds = (b: BoundingBox): LatLngBoundsExpression => [
  [b.southBoundLatitude, b.westBoundLongitude],
  [b.northBoundLatitude, b.eastBoundLongitude],
];

const KENYA_BOUNDS: LatLngBoundsExpression = [
  [KENYA_BBOX.south, KENYA_BBOX.west],
  [KENYA_BBOX.north, KENYA_BBOX.east],
];

function FitTo({ bounds }: { bounds: LatLngBoundsExpression }) {
  const map = useMap();
  const key = JSON.stringify(bounds);
  useEffect(() => {
    // The container can be 0×0 on first render (layout not settled), which makes
    // fitBounds jump to max zoom. Re-fit whenever the container gets a real size.
    let fitted = false;
    const fit = () => {
      map.invalidateSize();
      const { x, y } = map.getSize();
      if (x > 0 && y > 0 && !fitted) {
        map.fitBounds(bounds, { padding: [16, 16], maxZoom: 14 });
        fitted = true;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(map.getContainer());
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

export type BasemapId = 'streets' | 'light' | 'satellite' | 'none';
export type DisplayMode = 'auto' | 'footprints' | 'density';

export interface MapLayers {
  basemap: BasemapId;
  boundary: boolean;
  counties: boolean;
  display: DisplayMode;
  /** Draw the stored data instead of its bounding box */
  data: boolean;
  /** 0–1 fill opacity of dataset footprints */
  opacity: number;
}

export const DEFAULT_LAYERS: MapLayers = { basemap: 'streets', boundary: true, counties: true, display: 'auto', data: true, opacity: 0.12 };

export const BASEMAPS: Record<BasemapId, { label: string; attribution: string; url: (mode: ThemeMode) => string; invert: boolean } | null> = {
  streets: {
    label: 'Streets (OpenStreetMap)',
    url: () => 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    invert: true,
  },
  light: {
    label: 'Canvas (CARTO)',
    url: (m) => `https://{s}.basemaps.cartocdn.com/${m === 'dark' ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png`,
    attribution: '&copy; OpenStreetMap contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    invert: false,
  },
  satellite: {
    label: 'Satellite (Esri World Imagery)',
    url: () => 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics, GIS User Community',
    invert: false,
  },
  none: null,
};

export const resolveDisplay = (mode: DisplayMode, count: number): 'footprints' | 'density' =>
  mode === 'auto' ? (count > FOOTPRINT_LIMIT ? 'density' : 'footprints') : mode;

/** Title, size and a link; what is shown when a dataset on the map is clicked */
function DatasetPopup({ d, data }: { d: DatasetRecord; data?: MapData | null }) {
  return (
    <Popup>
      <strong>{d.metadata.title}</strong>
      <br />
      {DATA_TYPE_LABEL[dataTypeOf(d)]} · {formatBytes(d.metadata.transferSize)} · {d.metadata.otherConstraints}
      <br />
      {PROTOCOLS_FOR[dataTypeOf(d)].map((p) => SERVICES[p].short).join(', ')}
      {data?.kind === 'vector' && data.shown < data.total && (
        <><br />Showing {formatNumber(data.shown)} of {formatNumber(data.total)} features</>
      )}
      {data?.kind === 'raster' && data.min !== undefined && data.max !== undefined && (
        <><br />Values: {+data.min.toPrecision(3)} (dark) to {+data.max.toPrecision(3)} (bright)</>
      )}
      <br />
      <Link to={`/datasets/${d.id}`}>View metadata</Link>
    </Popup>
  );
}

const dataBounds = ([w, s, e, n]: MapData['bounds']): LatLngBoundsExpression => [[s, w], [n, e]];

function DatasetData({ d, data, color }: { d: DatasetRecord; data: MapData; color: string }) {
  if (data.kind === 'raster') {
    return (
      <ImageOverlay url={data.url} bounds={dataBounds(data.bounds)} opacity={0.85} interactive pane="rasters" alt={d.metadata.title}>
        <DatasetPopup d={d} data={data} />
      </ImageOverlay>
    );
  }
  const style = { color, weight: 2, fillOpacity: 0.3 };
  return (
    <GeoJSON key={color} data={data.geojson} style={style} pointToLayer={(_, latlng) => circleMarker(latlng, { ...style, radius: 4, weight: 1, fillOpacity: 0.7 })}>
      <DatasetPopup d={d} data={data} />
    </GeoJSON>
  );
}

interface Props {
  datasets?: DatasetRecord[];
  /** A single extent being edited / previewed (e.g. on the upload form) */
  extent?: BoundingBox;
  /** Point locations to preview, [lat, lon] (e.g. CSV rows) */
  points?: [number, number][];
  height?: number | string;
  fitTo?: 'kenya' | 'data';
  /** Zoom to and highlight this dataset */
  focus?: DatasetRecord | null;
  counties?: { name: string; lat: number; lon: number; datasets: number }[];
  /** Layer visibility / basemap, driven by <LayerControl>. */
  layers?: Partial<MapLayers>;
}

export default function ExtentMap({
  datasets = [], extent, points, height = 420, fitTo = 'kenya', focus, counties, layers,
}: Props) {
  const L = { ...DEFAULT_LAYERS, ...layers };
  const display = resolveDisplay(L.display, datasets.length);
  const fit = focus
    ? toBounds(focus.metadata.geographicExtent)
    : fitTo === 'data' && extent
      ? toBounds(extent)
      : fitTo === 'data' && datasets.length === 1
        ? toBounds(datasets[0].metadata.geographicExtent)
        : KENYA_BOUNDS;
  const mapData = useMapData(datasets, L.data && display === 'footprints');
  // Filled boxes would cover real data and catch its clicks
  const outlinesOnly = [...mapData.values()].some(Boolean);
  const maxCount = Math.max(1, ...(counties ?? []).map((c) => c.datasets));
  const { mode } = useThemeMode();
  const colors = TYPE_COLORS[mode];
  const ink = mode === 'dark' ? '#f4f4f4' : '#161616';
  const accent = mode === 'dark' ? '#4589ff' : '#0f62fe';
  const grid = useMemo(() => (display === 'density' ? densityGrid(datasets) : []), [display, datasets]);
  const binFor = (n: number) => [...DENSITY_BINS].reverse().find((b) => n >= b.min)!;

  return (
    <div className="extent-map" style={{ height }}>
      <MapContainer bounds={KENYA_BOUNDS} zoomSnap={0.25} preferCanvas style={{ height: '100%', width: '100%' }} scrollWheelZoom={false}>
        {BASEMAPS[L.basemap] && (
          <TileLayer
            key={`${L.basemap}-${mode}`}
            attribution={BASEMAPS[L.basemap]!.attribution}
            url={BASEMAPS[L.basemap]!.url(mode)}
            className={BASEMAPS[L.basemap]!.invert ? 'tiles-invertible' : undefined}
          />
        )}
        <FitTo bounds={fit} />
        {/* below the shapes, above the background */}
        <Pane name="rasters" style={{ zIndex: 350 }} />

        {display === 'density' &&
          grid
            .filter((c) => c.count > 0)
            .map((c) => (
              <Rectangle
                key={`${c.west}-${c.south}`}
                bounds={[[c.south, c.west], [c.north, c.east]]}
                pathOptions={{ stroke: false, fillColor: binFor(c.count).color, fillOpacity: 0.65 }}
              >
                <Tooltip sticky>{formatNumber(c.count)} dataset{c.count === 1 ? '' : 's'} cover this cell</Tooltip>
              </Rectangle>
            ))}

        {display === 'footprints' &&
          datasets.map((d) => {
            const data = mapData.get(d.id);
            const color = colors[dataTypeOf(d)];
            if (data) return <DatasetData key={d.id} d={d} data={data} color={color} />;
            return (
              <Rectangle
                key={`${d.id}-${outlinesOnly}`}
                bounds={toBounds(d.metadata.geographicExtent)}
                pathOptions={{ color, weight: 1.5, fill: !outlinesOnly, fillOpacity: L.opacity, dashArray: '6 4' }}
              >
                <DatasetPopup d={d} />
              </Rectangle>
            );
          })}

        {L.boundary && (
          <Polygon
            positions={KENYA_OUTLINE.map(([lon, lat]): [number, number] => [lat, lon])}
            pathOptions={{ color: L.basemap === 'satellite' ? '#f1c21b' : ink, weight: 2, fill: false, dashArray: '4 4' }}
          />
        )}

        {focus && (
          <Rectangle
            key={`${focus.id}-${!!mapData.get(focus.id)}`}
            bounds={toBounds(focus.metadata.geographicExtent)}
            pathOptions={{ color: '#ff832b', weight: 3, fill: !mapData.get(focus.id), fillOpacity: 0.1, dashArray: undefined }}
          >
            <Tooltip permanent direction="top">{focus.metadata.title}</Tooltip>
          </Rectangle>
        )}

        {extent && <Rectangle bounds={toBounds(extent)} pathOptions={{ color: accent, weight: 2, fillOpacity: 0.08 }} />}

        {points?.map(([lat, lon], i) => (
          <CircleMarker key={i} center={[lat, lon]} radius={3}
            pathOptions={{ color: accent, weight: 1, fillColor: accent, fillOpacity: 0.7 }} />
        ))}

        {L.counties &&
          counties?.map((c) => (
            <CircleMarker
              key={c.name}
              center={[c.lat, c.lon]}
              radius={4 + (c.datasets / maxCount) * 10}
              pathOptions={{
                color: c.datasets ? accent : '#8d8d8d',
                fillColor: c.datasets ? '#4589ff' : mode === 'dark' ? '#525252' : '#c6c6c6',
                fillOpacity: 0.8,
                weight: 1,
              }}
            >
              <Tooltip>
                {c.name}: {c.datasets} dataset{c.datasets === 1 ? '' : 's'}
              </Tooltip>
            </CircleMarker>
          ))}
      </MapContainer>

      {display === 'density' && (
        <div className="map-overlay-legend" aria-label="Density legend">
          <div className="map-overlay-legend__title">Datasets per 0.25° cell</div>
          <div className="map-overlay-legend__bins">
            {DENSITY_BINS.map((b, i) => (
              <span key={b.min}>
                <i style={{ background: b.color }} />
                {DENSITY_BINS[i + 1] ? (b.min === DENSITY_BINS[i + 1].min - 1 ? b.min : `${b.min}–${DENSITY_BINS[i + 1].min - 1}`) : `${b.min}+`}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function TypeLegend() {
  const colors = useTypeColors();
  return (
    <div className="map-legend">
      {(Object.keys(colors) as DataType[]).map((k) => (
        <span key={k}>
          <i style={{ background: colors[k] }} />
          {DATA_TYPE_LABEL[k]} ({PROTOCOLS_FOR[k].map((p) => SERVICES[p].short).join(', ')})
        </span>
      ))}
      <span>
        <i style={{ border: '2px dashed currentColor', width: 16, height: 0 }} />
        Kenya boundary (generalised)
      </span>
      <span>Dashed box: extent only, no file stored</span>
    </div>
  );
}
