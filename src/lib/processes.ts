/**
 * Raster processing offered through OGC API – Processes (planned on pygeoapi,
 * each process a small Python plug-in using rasterio / rasterstats).
 *
 * Execution: POST {OGC_API}/processes/{id}/execution with {"inputs": {...}}.
 * Add the header `Prefer: respond-async` to run as a job, then poll
 * GET {OGC_API}/jobs/{jobId} and fetch GET {OGC_API}/jobs/{jobId}/results.
 */
import type { DatasetRecord } from '../types/iso19115';
import { OGC_API, dataTypeOf, layerNameFor } from './services';

export interface ProcessInput {
  name: string;
  type: string;
  required: boolean;
  description: string;
}

export interface ProcessDef {
  id: string;
  title: string;
  description: string;
  /** Typical agricultural use */
  useCase: string;
  inputs: ProcessInput[];
  outputs: string;
  /** Minimum number of bands needed (e.g. 2 for a band index) */
  minBands?: number;
  /** Build the example "inputs" object for a given raster */
  exampleInputs: (raster: string, d: DatasetRecord) => Record<string, unknown>;
}

/** Reference boundary collection used for zonal examples */
const COUNTIES_COLLECTION = 'ke_county_boundaries';

export const PROCESSES: ProcessDef[] = [
  {
    id: 'raster-zonal-statistics',
    title: 'Zonal statistics',
    description: 'Summarise raster values inside each polygon of a zones layer.',
    useCase: 'Mean NDVI per farm parcel, total rainfall per county, yield estimate per ward.',
    inputs: [
      { name: 'raster', type: 'collection id', required: true, description: 'Raster to summarise.' },
      { name: 'zones', type: 'collection id or GeoJSON', required: true, description: 'Polygons: counties, wards, farm parcels or your own GeoJSON.' },
      { name: 'statistics', type: 'string[]', required: false, description: 'Any of count, min, max, mean, median, sum, std. Default: mean.' },
      { name: 'band', type: 'integer', required: false, description: 'Band number (1-based). Default: 1.' },
    ],
    outputs: 'GeoJSON (zones with statistics as properties) or CSV',
    exampleInputs: (raster) => ({
      raster,
      zones: { collection: COUNTIES_COLLECTION },
      statistics: ['mean', 'min', 'max'],
      band: 1,
    }),
  },
  {
    id: 'raster-clip',
    title: 'Clip to area',
    description: 'Cut the raster to a polygon or bounding box and return a Cloud Optimized GeoTIFF.',
    useCase: 'Extract imagery or a land-cover map for one county, irrigation scheme or farm.',
    inputs: [
      { name: 'raster', type: 'collection id', required: true, description: 'Raster to clip.' },
      { name: 'geometry', type: 'GeoJSON or bbox', required: true, description: 'Area to keep.' },
      { name: 'crs', type: 'EPSG code', required: false, description: 'Reproject the result. Default: native CRS.' },
    ],
    outputs: 'Cloud Optimized GeoTIFF',
    exampleInputs: (raster, d) => {
      const b = d.metadata.geographicExtent;
      const cx = (b.westBoundLongitude + b.eastBoundLongitude) / 2;
      const cy = (b.southBoundLatitude + b.northBoundLatitude) / 2;
      const w = Math.min(0.1, (b.eastBoundLongitude - b.westBoundLongitude) / 4);
      const h = Math.min(0.1, (b.northBoundLatitude - b.southBoundLatitude) / 4);
      return {
        raster,
        geometry: { bbox: [cx - w, cy - h, cx + w, cy + h].map((n) => +n.toFixed(4)) },
        crs: 'EPSG:4326',
      };
    },
  },
  {
    id: 'raster-band-index',
    title: 'Band index (NDVI, NDWI, …)',
    description: 'Compute a spectral index or custom band maths from a multi-band image.',
    useCase: 'Crop vigour (NDVI), water stress (NDWI), bare-soil detection.',
    minBands: 2,
    inputs: [
      { name: 'raster', type: 'collection id', required: true, description: 'Multi-band image (e.g. Sentinel-2 mosaic).' },
      { name: 'index', type: 'string', required: false, description: 'Preset: ndvi, ndwi, savi, evi. Or use expression.' },
      { name: 'expression', type: 'string', required: false, description: 'Custom band maths, e.g. (b4-b3)/(b4+b3).' },
      { name: 'bands', type: 'object', required: false, description: 'Map band roles to numbers, e.g. {"red": 3, "nir": 4}.' },
    ],
    outputs: 'Cloud Optimized GeoTIFF (Float32)',
    exampleInputs: (raster) => ({ raster, index: 'ndvi', bands: { red: 3, nir: 4 } }),
  },
  {
    id: 'raster-reclassify',
    title: 'Reclassify and summarise area',
    description: 'Group raster values into classes and report the area of each class.',
    useCase: 'Hectares of cropland per land-cover class, area under severe drought stress.',
    inputs: [
      { name: 'raster', type: 'collection id', required: true, description: 'Raster to reclassify.' },
      { name: 'classes', type: 'object[]', required: true, description: 'Value ranges, e.g. [{"min":0,"max":0.2,"label":"Low"}].' },
      { name: 'zones', type: 'collection id or GeoJSON', required: false, description: 'Optional: report area per class per zone.' },
    ],
    outputs: 'Cloud Optimized GeoTIFF + area table (JSON/CSV, hectares)',
    exampleInputs: (raster) => ({
      raster,
      classes: [
        { min: -1, max: 0.2, label: 'Bare / stressed' },
        { min: 0.2, max: 0.5, label: 'Moderate vegetation' },
        { min: 0.5, max: 1, label: 'Dense vegetation' },
      ],
    }),
  },
];

export interface ProcessOffer {
  def: ProcessDef;
  available: boolean;
  /** Why it isn't available for this dataset */
  reason?: string;
  url: string;
  curl: string;
}

/** Processes offered for a dataset (rasters only), with a ready-to-run example. */
export function processesFor(d: DatasetRecord): ProcessOffer[] {
  if (dataTypeOf(d) !== 'raster') return [];
  const raster = layerNameFor(d);
  const bands = Number(d.technical.bands ?? 1);
  return PROCESSES.map((def) => {
    const available = !def.minBands || bands >= def.minBands;
    const url = `${OGC_API}/processes/${def.id}/execution`;
    const body = JSON.stringify({ inputs: def.exampleInputs(raster, d) }, null, 2);
    return {
      def,
      available,
      reason: available ? undefined : `Needs at least ${def.minBands} bands; this raster has ${bands}.`,
      url,
      curl: `curl -X POST "${url}" \\\n  -H "X-API-Key: <your-api-key>" \\\n  -H "Content-Type: application/json" \\\n  -H "Prefer: respond-async" \\\n  -d '${body}'`,
    };
  });
}
