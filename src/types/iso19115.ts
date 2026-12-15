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

/** MD_RestrictionCode (B.5.24) */
export const RESTRICTION_CODES = [
  'copyright', 'patent', 'patentPending', 'trademark', 'license',
  'intellectualPropertyRights', 'restricted', 'otherRestrictions',
] as const;
export type RestrictionCode = (typeof RESTRICTION_CODES)[number];

/** MD_ClassificationCode (B.5.11) */
export const CLASSIFICATION_CODES = ['unclassified', 'restricted', 'confidential', 'secret', 'topSecret'] as const;
export type ClassificationCode = (typeof CLASSIFICATION_CODES)[number];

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
  accessConstraints: RestrictionCode;
  otherConstraints?: string; // e.g. license name / URL
  classification: ClassificationCode;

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
}
