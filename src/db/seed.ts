/**
 * Fictitious seed data for the mock database. All organisations, people and
 * datasets here are invented placeholders.
 */
import type {
  BoundingBox, DataFormat, DatasetRecord, MaintenanceFrequencyCode, PublicationStatus,
  ResponsibleParty, TopicCategoryCode,
} from '../types/iso19115';
import { SUPPORTED_FORMATS } from '../types/iso19115';

const MB = 1024 * 1024;

const agency = (org: string, name: string, email: string): ResponsibleParty => ({
  organisationName: org, individualName: name, email, role: 'pointOfContact',
});

const ORGS = {
  mapping: agency('National Mapping Office (sample)', 'A. Wanjiru', 'data@mapping.example.ke'),
  agri: agency('Agricultural Data Unit (sample)', 'P. Otieno', 'gis@agri.example.ke'),
  env: agency('Environmental Monitoring Centre (sample)', 'M. Chebet', 'eo@env.example.ke'),
  water: agency('Water Resources Directorate (sample)', 'J. Mwangi', 'hydro@water.example.ke'),
  transport: agency('Transport Infrastructure Board (sample)', 'K. Achieng', 'roads@transport.example.ke'),
  county: agency('County Planning GIS Office (sample)', 'S. Kiptoo', 'gis@county.example.ke'),
};

interface SeedInput {
  title: string;
  abstract: string;
  format: DataFormat;
  fileName: string;
  sizeMB: number;
  bbox: [number, number, number, number]; // W, S, E, N
  place: string;
  topic: TopicCategoryCode[];
  keywords: string[];
  org: ResponsibleParty;
  epsg: string;
  created: string;
  uploaded: string;
  publication: PublicationStatus;
  resolution?: number;
  scale?: number;
  freq?: MaintenanceFrequencyCode;
  technical: Record<string, string | number>;
  lineage: string;
}

const bb = ([w, s, e, n]: [number, number, number, number]): BoundingBox => ({
  westBoundLongitude: w, southBoundLatitude: s, eastBoundLongitude: e, northBoundLatitude: n,
});

function make(i: number, s: SeedInput): DatasetRecord {
  const fmt = SUPPORTED_FORMATS[s.format];
  const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  return {
    id,
    format: s.format,
    fileName: s.fileName,
    technical: s.technical,
    publication: s.publication,
    uploadedBy: s.org.individualName ?? s.org.organisationName,
    uploadedAt: s.uploaded,
    metadata: {
      fileIdentifier: id,
      language: 'eng',
      characterSet: 'utf8',
      hierarchyLevel: 'dataset',
      contact: { ...s.org, role: 'pointOfContact' },
      dateStamp: s.uploaded,
      metadataStandardName: 'ISO 19115:2003/19139',
      metadataStandardVersion: '1.0',
      title: s.title,
      dates: [
        { date: s.created, dateType: 'creation' },
        ...(s.publication === 'published' ? [{ date: s.uploaded.slice(0, 10), dateType: 'publication' as const }] : []),
      ],
      abstract: s.abstract,
      status: 'completed',
      pointOfContact: { ...s.org, role: 'custodian' },
      keywords: s.keywords,
      topicCategory: s.topic,
      spatialRepresentationType: s.format === 'GeoTIFF' ? 'grid' : 'vector',
      spatialResolutionMetres: s.resolution,
      equivalentScale: s.scale,
      resourceLanguage: 'eng',
      maintenanceFrequency: s.freq ?? 'asNeeded',
      geographicExtent: bb(s.bbox),
      geographicDescription: s.place,
      temporalExtent: { begin: s.created, end: s.created },
      referenceSystem: { code: s.epsg, codeSpace: 'EPSG' },
      useLimitation: 'For planning and research purposes. Not for legal boundary determination.',
      accessConstraints: 'license',
      otherConstraints: 'CC BY 4.0',
      classification: 'unclassified',
      distributionFormat: { name: fmt.name, version: fmt.version },
      transferSize: Math.round(s.sizeMB * MB),
      lineage: s.lineage,
    },
  };
}

export const SEED_DATASETS: DatasetRecord[] = [
  make(1, {
    title: 'Kenya County Boundaries 2024', format: 'Shapefile', fileName: 'ke_counties_2024.zip', sizeMB: 18.4,
    abstract: 'Administrative boundaries of the 47 counties of Kenya, harmonised to the national geodetic framework.',
    bbox: [33.89, -4.68, 41.9, 5.51], place: 'Kenya (national)', topic: ['boundaries'],
    keywords: ['administrative units', 'counties', 'boundaries'], org: ORGS.mapping, epsg: '4326',
    created: '2024-03-01', uploaded: '2025-11-12T09:30:00Z', publication: 'published', scale: 50000, freq: 'annually',
    technical: { features: 47, geometry: 'MultiPolygon', fields: 6 },
    lineage: 'Digitised from 1:50,000 topographic sheets and gazetted boundary descriptions; edge-matched to neighbouring countries.',
  }),
  make(2, {
    title: 'National Digital Elevation Model 30 m', format: 'GeoTIFF', fileName: 'ke_dem_30m.tif', sizeMB: 2380,
    abstract: 'Void-filled 30 m digital elevation model mosaic covering the whole of Kenya.',
    bbox: [33.8, -4.75, 42.0, 5.6], place: 'Kenya (national)', topic: ['elevation'],
    keywords: ['DEM', 'elevation', 'terrain'], org: ORGS.mapping, epsg: '4326',
    created: '2023-06-15', uploaded: '2025-12-03T14:10:00Z', publication: 'published', resolution: 30,
    technical: { bands: 1, dataType: 'Int16', width: 29520, height: 36720 },
    lineage: 'Mosaicked from SRTM-derived tiles, voids filled using bilinear interpolation, resampled to 1 arc-second.',
  }),
  make(3, {
    title: 'Meru County Land Use / Land Cover 2025', format: 'GeoTIFF', fileName: 'meru_lulc_2025.tif', sizeMB: 412,
    abstract: 'Ten-class land use and land cover classification of Meru County derived from Sentinel-2 imagery.',
    bbox: [37.1, -0.35, 38.5, 0.75], place: 'Meru', topic: ['imageryBaseMapsEarthCover', 'environment'],
    keywords: ['LULC', 'Sentinel-2', 'classification'], org: ORGS.env, epsg: '32737',
    created: '2025-08-20', uploaded: '2026-01-21T08:00:00Z', publication: 'published', resolution: 10,
    technical: { bands: 1, dataType: 'Byte', width: 15600, height: 12200 },
    lineage: 'Random forest classification of a dry-season Sentinel-2 median composite, validated with 1,200 field points (OA 87%).',
  }),
  make(4, {
    title: 'Kericho Coffee Farm Parcels', format: 'GPKG', fileName: 'kericho_coffee_farms.gpkg', sizeMB: 46.2,
    abstract: 'Smallholder and estate coffee farm parcels mapped in Kericho County.',
    bbox: [35.0, -0.65, 35.6, -0.1], place: 'Kericho', topic: ['farming'],
    keywords: ['coffee', 'farms', 'agriculture'], org: ORGS.agri, epsg: '4326',
    created: '2025-10-02', uploaded: '2026-02-14T11:45:00Z', publication: 'published', scale: 5000,
    technical: { layers: 2, features: 18452, geometry: 'Polygon' },
    lineage: 'Field survey with mobile data collection, refined against 0.5 m satellite imagery.',
  }),
  make(5, {
    title: 'Nakuru Sentinel-2 Mosaic Q1 2026', format: 'GeoTIFF', fileName: 'nakuru_s2_2026q1.tif', sizeMB: 1650,
    abstract: 'Cloud-free four-band (RGB+NIR) surface reflectance mosaic of Nakuru County.',
    bbox: [35.45, -1.15, 36.6, 0.25], place: 'Nakuru', topic: ['imageryBaseMapsEarthCover'],
    keywords: ['mosaic', 'Sentinel-2', 'RGBNIR'], org: ORGS.env, epsg: '32737',
    created: '2026-04-01', uploaded: '2026-05-06T10:20:00Z', publication: 'published', resolution: 10, freq: 'quarterly',
    technical: { bands: 4, dataType: 'UInt16', width: 12800, height: 15500 },
    lineage: 'Median of L2A scenes Jan–Mar 2026 after SCL cloud masking.',
  }),
  make(6, {
    title: 'Classified Road Network', format: 'GeoJSON', fileName: 'ke_roads_classified.geojson', sizeMB: 96.8,
    abstract: 'Classified national, county and urban road network with surface type attributes.',
    bbox: [33.95, -4.65, 41.8, 5.3], place: 'Kenya (national)', topic: ['transportation'],
    keywords: ['roads', 'transport', 'network'], org: ORGS.transport, epsg: '4326',
    created: '2025-05-10', uploaded: '2026-03-02T16:00:00Z', publication: 'published', scale: 25000, freq: 'biannually',
    technical: { features: 152340, geometry: 'LineString' },
    lineage: 'Compiled from agency road inventories and GPS centreline surveys.',
  }),
  make(7, {
    title: 'Rural Water Points Inventory', format: 'GeoJSON', fileName: 'water_points_2026.geojson', sizeMB: 7.3,
    abstract: 'Boreholes, shallow wells, springs and water kiosks with functionality status.',
    bbox: [36.5, -3.0, 41.0, 4.2], place: 'ASAL counties', topic: ['inlandWaters', 'utilitiesCommunication'],
    keywords: ['water points', 'boreholes', 'WASH'], org: ORGS.water, epsg: '4326',
    created: '2026-02-10', uploaded: '2026-06-18T07:40:00Z', publication: 'published', freq: 'monthly',
    technical: { features: 23110, geometry: 'Point' },
    lineage: 'Aggregated from county water office registers and field verification.',
  }),
  make(8, {
    title: 'Rangeland Condition Index 2026', format: 'GeoTIFF', fileName: 'rangeland_condition_2026.tif', sizeMB: 288,
    abstract: 'Vegetation condition index for northern rangelands derived from MODIS NDVI anomalies.',
    bbox: [34.0, 0.0, 41.9, 5.0], place: 'Northern rangelands', topic: ['environment', 'farming'],
    keywords: ['rangelands', 'NDVI', 'drought'], org: ORGS.env, epsg: '4326',
    created: '2026-07-01', uploaded: '2026-08-09T12:00:00Z', publication: 'published', resolution: 250, freq: 'monthly',
    technical: { bands: 1, dataType: 'Float32', width: 3500, height: 2200 },
    lineage: 'MODIS MOD13Q1 NDVI anomalies against a 2001–2025 baseline.',
  }),
  make(9, {
    title: 'Nairobi Building Footprints', format: 'GPKG', fileName: 'nairobi_buildings.gpkg', sizeMB: 312,
    abstract: 'Building footprints extracted for Nairobi City County with height estimates.',
    bbox: [36.65, -1.45, 37.1, -1.16], place: 'Nairobi', topic: ['structure', 'planningCadastre'],
    keywords: ['buildings', 'urban', 'footprints'], org: ORGS.county, epsg: '4326',
    created: '2026-03-30', uploaded: '2026-09-11T09:05:00Z', publication: 'pendingReview', scale: 2500,
    technical: { layers: 1, features: 612884, geometry: 'Polygon' },
    lineage: 'Deep-learning extraction from 30 cm imagery with manual QA on a 5% sample.',
  }),
  make(10, {
    title: 'Coastal Mangrove Extent', format: 'Shapefile', fileName: 'coast_mangroves.zip', sizeMB: 12.1,
    abstract: 'Mangrove forest extent along the Kenyan coastline.',
    bbox: [39.2, -4.7, 41.6, -1.6], place: 'Kwale, Mombasa, Kilifi, Lamu', topic: ['biota', 'oceans'],
    keywords: ['mangroves', 'coast', 'blue carbon'], org: ORGS.env, epsg: '4326',
    created: '2025-11-15', uploaded: '2026-10-04T13:30:00Z', publication: 'published', scale: 10000,
    technical: { features: 3412, geometry: 'Polygon', fields: 5 },
    lineage: 'Object-based classification of Sentinel-1/2 time series, verified with drone imagery.',
  }),
  make(11, {
    title: 'Western Kenya Soil Fertility Samples', format: 'Shapefile', fileName: 'west_soil_samples.zip', sizeMB: 3.4,
    abstract: 'Georeferenced topsoil samples with pH, organic carbon and NPK laboratory results.',
    bbox: [33.95, -1.2, 35.4, 1.3], place: 'Western & Nyanza counties', topic: ['geoscientificInformation', 'farming'],
    keywords: ['soil', 'fertility', 'samples'], org: ORGS.agri, epsg: '21036',
    created: '2025-09-01', uploaded: '2026-11-02T15:15:00Z', publication: 'pendingReview',
    technical: { features: 4820, geometry: 'Point', fields: 14 },
    lineage: 'Stratified random sampling at 0–20 cm, analysed by wet chemistry and MIR spectroscopy.',
  }),
  make(12, {
    title: 'Vihiga County Orthophoto July 2026', format: 'GeoTIFF', fileName: 'vihiga_ortho_jul2026.tif', sizeMB: 3920,
    abstract: 'Very-high-resolution orthorectified imagery of Vihiga County.',
    bbox: [34.55, -0.05, 34.85, 0.2], place: 'Vihiga', topic: ['imageryBaseMapsEarthCover'],
    keywords: ['orthophoto', 'VHR', 'imagery'], org: ORGS.county, epsg: '32736',
    created: '2026-07-20', uploaded: '2026-11-24T10:00:00Z', publication: 'draft', resolution: 0.5,
    technical: { bands: 4, dataType: 'Byte', width: 66800, height: 55600 },
    lineage: 'Pan-sharpened 50 cm imagery orthorectified with the national 30 m DEM and 24 GCPs.',
  }),
];
