/**
 * Once ingested, a dataset is no longer distributed in its upload format.
 * It is published through OGC services and users choose the output format:
 *   raster → WMS (portrayal) + WCS (data download)
 *   vector → WFS + OGC API – Features
 * Rasters can also be analysed server-side through OGC API – Processes
 * (see lib/processes.ts).
 *
 * Endpoints are derived from config so the mock DB needs no service records.
 * Point VITE_OGC_BASE_URL / VITE_OGC_API_URL at the real GeoServer / pygeoapi.
 */
import type { DataFormat, DatasetRecord } from '../types/iso19115';

export type DataType = 'raster' | 'vector';

export const DATA_TYPE_OF: Record<DataFormat, DataType> = {
  GeoTIFF: 'raster',
  GPKG: 'vector',
  Shapefile: 'vector',
  GeoJSON: 'vector',
  CSV: 'vector',
  XLSX: 'vector',
};

/** A GeoPackage may hold tiles/gridded coverage — respect the stored representation type */
export const dataTypeOf = (d: DatasetRecord): DataType =>
  d.metadata.spatialRepresentationType === 'grid' ? 'raster' : DATA_TYPE_OF[d.format];

export const DATA_TYPE_LABEL: Record<DataType, string> = { raster: 'Raster', vector: 'Vector' };

export type ServiceProtocol = 'OGC:WMS' | 'OGC:WCS' | 'OGC:WFS' | 'OGCAPI:Features' | 'OGCAPI:Processes';

export interface ServiceInfo {
  protocol: ServiceProtocol;
  short: string;
  name: string;
  description: string;
  outputFormats: string[];
}

export const SERVICES: Record<ServiceProtocol, ServiceInfo> = {
  'OGC:WMS': {
    protocol: 'OGC:WMS', short: 'WMS', name: 'Web Map Service 1.3.0',
    description: 'Rendered map images for viewing in GIS clients and web maps.',
    outputFormats: ['image/png', 'image/jpeg', 'image/geotiff', 'application/pdf'],
  },
  'OGC:WCS': {
    protocol: 'OGC:WCS', short: 'WCS', name: 'Web Coverage Service 2.0.1',
    description: 'Raw raster values for analysis, with subsetting and reprojection.',
    outputFormats: ['image/tiff (Cloud Optimized GeoTIFF)', 'application/x-netcdf', 'image/png'],
  },
  'OGC:WFS': {
    protocol: 'OGC:WFS', short: 'WFS', name: 'Web Feature Service 2.0.0',
    description: 'Vector features with attributes, filterable by bbox and CQL.',
    outputFormats: ['application/json (GeoJSON)', 'GML 3.2', 'SHAPE-ZIP', 'application/geopackage+sqlite3', 'text/csv', 'KML'],
  },
  'OGCAPI:Features': {
    protocol: 'OGCAPI:Features', short: 'OGC API – Features', name: 'OGC API – Features Part 1 & 2',
    description: 'RESTful JSON access to features, paging and CRS negotiation.',
    outputFormats: ['application/geo+json', 'text/html', 'application/vnd.ogc.fg+json (JSON-FG)'],
  },
  'OGCAPI:Processes': {
    protocol: 'OGCAPI:Processes', short: 'Processes', name: 'OGC API – Processes Part 1',
    description: 'Server-side raster analysis: zonal statistics, clipping, band indices, reclassification.',
    outputFormats: ['image/tiff (Cloud Optimized GeoTIFF)', 'application/json', 'application/geo+json', 'text/csv'],
  },
};

export const PROTOCOLS_FOR: Record<DataType, ServiceProtocol[]> = {
  raster: ['OGC:WMS', 'OGC:WCS'],
  vector: ['OGC:WFS', 'OGCAPI:Features'],
};

/** Analysis APIs offered on top of distribution (rasters only for now) */
export const PROCESSING_FOR: Record<DataType, ServiceProtocol[]> = {
  raster: ['OGCAPI:Processes'],
  vector: [],
};

export const OGC_BASE = (import.meta.env.VITE_OGC_BASE_URL as string | undefined) ?? 'https://datahub.example.ke/geoserver';
export const OGC_API = (import.meta.env.VITE_OGC_API_URL as string | undefined) ?? 'https://datahub.example.ke/ogcapi';
export const WORKSPACE = 'datahub';
/** True once real server URLs are configured; until then service health is simulated */
export const OGC_CONFIGURED = !!import.meta.env.VITE_OGC_BASE_URL || !!import.meta.env.VITE_OGC_API_URL;

/** Service-level URL used for health checks (capabilities document / landing page) */
export function serviceRootUrl(p: ServiceProtocol): string {
  switch (p) {
    case 'OGC:WMS':
      return `${OGC_BASE}/${WORKSPACE}/wms?service=WMS&version=1.3.0&request=GetCapabilities`;
    case 'OGC:WCS':
      return `${OGC_BASE}/${WORKSPACE}/wcs?service=WCS&version=2.0.1&request=GetCapabilities`;
    case 'OGC:WFS':
      return `${OGC_BASE}/${WORKSPACE}/wfs?service=WFS&version=2.0.0&request=GetCapabilities`;
    case 'OGCAPI:Features':
      return `${OGC_API}/collections?f=json`;
    case 'OGCAPI:Processes':
      return `${OGC_API}/processes?f=json`;
  }
}

export const layerNameFor = (d: DatasetRecord) =>
  d.metadata.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48) +
  '_' + d.id.slice(-6);

export interface Endpoint extends ServiceInfo {
  /** Capabilities / landing URL — what goes into ISO CI_OnlineResource.linkage */
  url: string;
  /** Resource name inside the service (layer / coverage / feature type / collection) */
  resource: string;
  /** Example request a user can paste into a browser or client */
  example: string;
}

export function endpointsFor(d: DatasetRecord): Endpoint[] {
  const layer = layerNameFor(d);
  const qn = `${WORKSPACE}:${layer}`;
  const b = d.metadata.geographicExtent;
  // WMS 1.3.0 with EPSG:4326 uses lat/lon axis order
  const bbox130 = [b.southBoundLatitude, b.westBoundLongitude, b.northBoundLatitude, b.eastBoundLongitude].map((n) => n.toFixed(4)).join(',');
  return PROTOCOLS_FOR[dataTypeOf(d)].map((p): Endpoint => {
    const info = SERVICES[p];
    switch (p) {
      case 'OGC:WMS':
        return {
          ...info, resource: qn,
          url: `${OGC_BASE}/${WORKSPACE}/wms?service=WMS&version=1.3.0&request=GetCapabilities`,
          example: `${OGC_BASE}/${WORKSPACE}/wms?service=WMS&version=1.3.0&request=GetMap&layers=${qn}&crs=EPSG:4326&bbox=${bbox130}&width=768&height=768&format=image/png`,
        };
      case 'OGC:WCS':
        return {
          ...info, resource: `${WORKSPACE}__${layer}`,
          url: `${OGC_BASE}/${WORKSPACE}/wcs?service=WCS&version=2.0.1&request=GetCapabilities`,
          example: `${OGC_BASE}/${WORKSPACE}/wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=${WORKSPACE}__${layer}&format=image/tiff`,
        };
      case 'OGC:WFS':
        return {
          ...info, resource: qn,
          url: `${OGC_BASE}/${WORKSPACE}/wfs?service=WFS&version=2.0.0&request=GetCapabilities`,
          example: `${OGC_BASE}/${WORKSPACE}/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=${qn}&outputFormat=application/json&count=100`,
        };
      case 'OGCAPI:Features':
        return {
          ...info, resource: layer,
          url: `${OGC_API}/collections/${layer}`,
          example: `${OGC_API}/collections/${layer}/items?f=json&limit=100&bbox=${[b.westBoundLongitude, b.southBoundLatitude, b.eastBoundLongitude, b.northBoundLatitude].map((n) => n.toFixed(4)).join(',')}`,
        };
      case 'OGCAPI:Processes':
        return { ...info, resource: layer, url: `${OGC_API}/processes`, example: `${OGC_API}/processes?f=json` };
    }
  });
}

/** Processing APIs for a dataset (OGC API – Processes for rasters) */
export function processingEndpointsFor(d: DatasetRecord): Endpoint[] {
  const layer = layerNameFor(d);
  return PROCESSING_FOR[dataTypeOf(d)].map((p) => ({
    ...SERVICES[p], resource: layer, url: `${OGC_API}/processes`, example: `${OGC_API}/processes?f=json`,
  }));
}

/** Services are only live for published records; others are provisioned on approval. */
export const servicesLive = (d: DatasetRecord) => d.publication === 'published';
