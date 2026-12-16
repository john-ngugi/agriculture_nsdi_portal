/**
 * ISO 19115:2003 (encoded as ISO/TS 19139) core metadata model.
 * Field names follow the ISO element names so the model maps 1:1 onto XML
 * and onto a future relational / PostGIS schema.
 *
 * Only the "core metadata for geographic datasets" (ISO 19115 §6.5) plus a few
 * datahub-relevant optional elements are modelled for the first draft.
 */

/** MD_TopicCategoryCode (ISO 19115 B.5.27) */
export const TOPIC_CATEGORIES = [
  { code: 'farming', label: 'Farming' },
  { code: 'biota', label: 'Biota' },
  { code: 'boundaries', label: 'Boundaries' },
  { code: 'climatologyMeteorologyAtmosphere', label: 'Climatology / Meteorology / Atmosphere' },
  { code: 'economy', label: 'Economy' },
  { code: 'elevation', label: 'Elevation' },
  { code: 'environment', label: 'Environment' },
  { code: 'geoscientificInformation', label: 'Geoscientific information' },
  { code: 'health', label: 'Health' },
  { code: 'imageryBaseMapsEarthCover', label: 'Imagery / Base maps / Earth cover' },
  { code: 'intelligenceMilitary', label: 'Intelligence / Military' },
  { code: 'inlandWaters', label: 'Inland waters' },
  { code: 'location', label: 'Location' },
  { code: 'oceans', label: 'Oceans' },
  { code: 'planningCadastre', label: 'Planning / Cadastre' },
  { code: 'society', label: 'Society' },
  { code: 'structure', label: 'Structure' },
  { code: 'transportation', label: 'Transportation' },
  { code: 'utilitiesCommunication', label: 'Utilities / Communication' },
] as const;
export type TopicCategoryCode = (typeof TOPIC_CATEGORIES)[number]['code'];

/** CI_RoleCode (B.5.5) */
export const ROLE_CODES = [
  'resourceProvider', 'custodian', 'owner', 'user', 'distributor', 'originator',
  'pointOfContact', 'principalInvestigator', 'processor', 'publisher', 'author',
] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

/** Agric CoP holds public data only, each dataset under one of these open licences (Licence in backend/app/schemas.py) */
export const LICENCES = [
  { id: 'CC0 1.0', label: 'CC0 1.0 — no conditions', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  { id: 'CC BY 4.0', label: 'CC BY 4.0 — credit the source', url: 'https://creativecommons.org/licenses/by/4.0/' },
  { id: 'CC BY-SA 4.0', label: 'CC BY-SA 4.0 — credit, share alike', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  { id: 'CC BY-NC 4.0', label: 'CC BY-NC 4.0 — credit, non-commercial', url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
  { id: 'CC BY-NC-SA 4.0', label: 'CC BY-NC-SA 4.0 — credit, non-commercial, share alike', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
  { id: 'ODbL 1.0', label: 'ODbL 1.0 — open database, share alike', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
] as const;
export type LicenceId = (typeof LICENCES)[number]['id'];

/** MD_ProgressCode (B.5.23) */
export const PROGRESS_CODES = [
  'completed', 'historicalArchive', 'obsolete', 'onGoing', 'planned', 'required', 'underDevelopment',
] as const;
export type ProgressCode = (typeof PROGRESS_CODES)[number];

/** MD_MaintenanceFrequencyCode (B.5.18) */
export const MAINTENANCE_CODES = [
  'continual', 'daily', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'biannually',
  'annually', 'asNeeded', 'irregular', 'notPlanned', 'unknown',
] as const;
export type MaintenanceFrequencyCode = (typeof MAINTENANCE_CODES)[number];

/** MD_SpatialRepresentationTypeCode (B.5.26) */
export type SpatialRepresentationType = 'vector' | 'grid' | 'textTable' | 'tin' | 'stereoModel' | 'video';

/** CI_DateTypeCode (B.5.2) */
export type DateTypeCode = 'creation' | 'publication' | 'revision';

/** MD_ScopeCode (B.5.25) — subset */
export type ScopeCode = 'dataset' | 'series' | 'service';

/**
 * Supported *upload* (ingest) formats. After ingest the data is distributed through
 * OGC services (see lib/services.ts), so this is only the source format.
 */
export const SUPPORTED_FORMATS = {
  GPKG: { name: 'GeoPackage', version: '1.3', ext: ['.gpkg'], mime: 'application/geopackage+sqlite3' },
  GeoTIFF: { name: 'GeoTIFF', version: '1.1', ext: ['.tif', '.tiff'], mime: 'image/tiff; application=geotiff' },
  Shapefile: { name: 'ESRI Shapefile', version: '1.0', ext: ['.shp', '.zip'], mime: 'application/x-esri-shape' },
  GeoJSON: { name: 'GeoJSON', version: 'RFC 7946', ext: ['.geojson', '.json'], mime: 'application/geo+json' },
  CSV: { name: 'CSV (point coordinates)', version: 'RFC 4180', ext: ['.csv', '.txt'], mime: 'text/csv' },
  XLSX: {
    name: 'Excel workbook (point coordinates)', version: 'Office Open XML', ext: ['.xlsx'],
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
} as const;
export type DataFormat = keyof typeof SUPPORTED_FORMATS;

/** CI_ResponsibleParty */
export interface ResponsibleParty {
  individualName?: string;
  organisationName: string;
  positionName?: string;
  email: string;
  phone?: string;
  role: RoleCode;
}

/** EX_GeographicBoundingBox — always WGS 84 decimal degrees */
export interface BoundingBox {
  westBoundLongitude: number;
  eastBoundLongitude: number;
  southBoundLatitude: number;
  northBoundLatitude: number;
}

export interface CitationDate {
  date: string; // ISO 8601 date
  dateType: DateTypeCode;
}

/** Datahub workflow state — not ISO, used by the portal */
export type PublicationStatus = 'draft' | 'pendingReview' | 'published' | 'rejected';

export interface DatasetMetadata {
  // ---- MD_Metadata (metadata about the metadata) ----
  fileIdentifier: string; // UUID
  language: string; // ISO 639-2, e.g. "eng"
  characterSet: 'utf8';
  hierarchyLevel: ScopeCode;
  contact: ResponsibleParty; // metadata point of contact
  dateStamp: string; // ISO 8601 date-time
  metadataStandardName: string;
  metadataStandardVersion: string;

  // ---- MD_DataIdentification ----
  title: string;
  alternateTitle?: string;
  dates: CitationDate[];
  abstract: string;
  purpose?: string;
  status: ProgressCode;
  pointOfContact: ResponsibleParty;
  keywords: string[];
  topicCategory: TopicCategoryCode[];
  spatialRepresentationType: SpatialRepresentationType;
  /** Equivalent scale denominator (vector) */
  equivalentScale?: number;
  /** Ground sample distance in metres (raster) */
  spatialResolutionMetres?: number;
  resourceLanguage: string;
  maintenanceFrequency: MaintenanceFrequencyCode;

  // ---- EX_Extent ----
  geographicExtent: BoundingBox;
  geographicDescription?: string; // e.g. county / place name
  temporalExtent?: { begin: string; end: string };

  // ---- MD_ReferenceSystem ----
  referenceSystem: { code: string; codeSpace: 'EPSG' };

  // ---- MD_Constraints / MD_LegalConstraints / MD_SecurityConstraints ----
  useLimitation: string;
  accessConstraints: 'license';
  otherConstraints: LicenceId;
  classification: 'unclassified';

  // ---- MD_Distribution ----
  /** Source (ingest) format. Distribution formats/endpoints are derived from the OGC services. */
  distributionFormat: { name: string; version: string };
  transferSize: number; // bytes (ISO uses MB; we keep bytes and convert on export)
  onlineResource?: string;

  // ---- DQ_DataQuality / LI_Lineage ----
  lineage: string;
}

/** A stored dataset = metadata + portal-level (non-ISO) attributes */
export interface DatasetRecord {
  id: string;
  metadata: DatasetMetadata;
  /** Source format of the uploaded file — used for ingest only, not for distribution */
  format: DataFormat;
  fileName: string;
  /** Vector: feature count; Raster: band count etc. */
  technical: Record<string, string | number>;
  publication: PublicationStatus;
  uploadedBy: string;
  /** Attribute schema of vector features (e.g. columns kept from a CSV) */
  attributes?: { name: string; type: string }[];
  /** Portal user id of the uploader (absent for seed/legacy records) */
  ownerId?: string;
  uploadedAt: string;
  /** The server stores the data file, so it can be drawn on the map */
  hasFile?: boolean;
}
