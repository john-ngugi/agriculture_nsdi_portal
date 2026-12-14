import { Tag } from '@carbon/react';
import type { DataFormat, DatasetRecord, PublicationStatus } from '../types/iso19115';
import { DATA_TYPE_LABEL, PROCESSING_FOR, PROTOCOLS_FOR, SERVICES, dataTypeOf, servicesLive, type DataType } from '../lib/services';

const STATUS: Record<PublicationStatus, { label: string; type: 'green' | 'blue' | 'gray' | 'red' }> = {
  published: { label: 'Published', type: 'green' },
  pendingReview: { label: 'Pending review', type: 'blue' },
  draft: { label: 'Draft', type: 'gray' },
  rejected: { label: 'Rejected', type: 'red' },
};

export function StatusTag({ status, size = 'sm' }: { status: PublicationStatus; size?: 'sm' | 'md' }) {
  const s = STATUS[status];
  return (
    <Tag type={s.type} size={size}>
      {s.label}
    </Tag>
  );
}

const FORMAT_TAG: Record<DataFormat, 'purple' | 'cyan' | 'teal' | 'magenta' | 'cool-gray' | 'green'> = {
  GeoTIFF: 'purple',
  GPKG: 'cyan',
  Shapefile: 'teal',
  GeoJSON: 'magenta',
  CSV: 'cool-gray',
  XLSX: 'green',
};

export function FormatTag({ format }: { format: DataFormat }) {
  return (
    <Tag type={FORMAT_TAG[format]} size="sm">
      {format}
    </Tag>
  );
}

export function DataTypeTag({ type }: { type: DataType }) {
  return (
    <Tag type={type === 'raster' ? 'purple' : 'teal'} size="sm">
      {DATA_TYPE_LABEL[type]}
    </Tag>
  );
}

/** OGC services a dataset is (or will be) published through */
export function ServiceTags({ record }: { record: DatasetRecord }) {
  const live = servicesLive(record);
  return (
    <span className="tag-row">
      {[...PROTOCOLS_FOR[dataTypeOf(record)], ...PROCESSING_FOR[dataTypeOf(record)]].map((p) => (
        <Tag key={p} type={live ? 'blue' : 'outline'} size="sm" title={live ? 'Live' : 'Provisioned on publish'}>
          {SERVICES[p].short}
        </Tag>
      ))}
    </span>
  );
}

export const STATUS_LABELS = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label])) as Record<
  PublicationStatus,
  string
>;
