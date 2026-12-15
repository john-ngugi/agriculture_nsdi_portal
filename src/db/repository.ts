/**
 * Data-access layer. The UI only talks to the `DatasetRepository` interface,
 * so the fictitious localStorage implementation below can be swapped for a
 * REST/PostGIS-backed one (e.g. `HttpDatasetRepository`) without touching pages.
 */
import type { DatasetRecord, PublicationStatus } from '../types/iso19115';
import { SEED_DATASETS } from './seed';
import { syntheticDatasets } from './synthetic';
import { dataTypeOf, type DataType } from '../lib/services';
import { notifyDatasetRemoved, notifyDatasetStatus, type Actor } from './notifications';

export interface DatasetQuery {
  text?: string;
  /** Source (upload) format — kept for ingest audits */
  format?: string;
  /** raster | vector — how the dataset is served after ingest */
  dataType?: DataType;
  topic?: string;
  publication?: PublicationStatus;
}

export interface DatasetRepository {
  list(query?: DatasetQuery): Promise<DatasetRecord[]>;
  get(id: string): Promise<DatasetRecord | undefined>;
  // `actor` is who made the change: they are named in, and left out of, the notifications it triggers
  create(record: DatasetRecord, file?: File, actor?: Actor): Promise<DatasetRecord>;
  updateStatus(id: string, status: PublicationStatus, actor?: Actor): Promise<void>;
  remove(id: string, actor?: Actor): Promise<void>;
  reset(): Promise<void>;
  /** Development only: add N synthetic records to test the UI at scale */
  loadSynthetic?(n: number): Promise<void>;
}

const KEY = 'kadh.mockdb.datasets.v1';
const delay = (ms = 150) => new Promise((r) => setTimeout(r, ms));

class LocalStorageRepository implements DatasetRepository {
  private read(): DatasetRecord[] {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw) as DatasetRecord[];
    } catch {
      /* storage unavailable — fall back to seed */
    }
    this.write(SEED_DATASETS);
    return structuredClone(SEED_DATASETS);
  }

  private write(rows: DatasetRecord[]) {
    try {
      localStorage.setItem(KEY, JSON.stringify(rows));
    } catch {
      /* ignore quota / private mode */
    }
    window.dispatchEvent(new Event('kadh:db-changed'));
  }

  async list(q: DatasetQuery = {}) {
    await delay();
    const text = q.text?.toLowerCase().trim();
    return this.read()
      .filter((d) => !q.format || d.format === q.format)
      .filter((d) => !q.dataType || dataTypeOf(d) === q.dataType)
      .filter((d) => !q.topic || d.metadata.topicCategory.includes(q.topic as never))
      .filter((d) => !q.publication || d.publication === q.publication)
      .filter((d) =>
        !text ||
        [d.metadata.title, d.metadata.abstract, d.metadata.geographicDescription, ...d.metadata.keywords, d.fileName]
          .join(' ')
          .toLowerCase()
          .includes(text),
      )
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }

  async get(id: string) {
    await delay(60);
    return this.read().find((d) => d.id === id);
  }

  // The mock DB stores metadata only; the binary file is discarded.
  async create(record: DatasetRecord, _file?: File, actor?: Actor) {
    await delay(400);
    this.write([record, ...this.read()]);
    notifyDatasetStatus(record, record.publication, actor);
    return record;
  }

  async updateStatus(id: string, status: PublicationStatus, actor?: Actor) {
    const rows = this.read().map((d) =>
      d.id === id
        ? {
            ...d,
            publication: status,
            metadata: {
              ...d.metadata,
              dateStamp: new Date().toISOString(),
              dates:
                status === 'published' && !d.metadata.dates.some((x) => x.dateType === 'publication')
                  ? [...d.metadata.dates, { date: new Date().toISOString().slice(0, 10), dateType: 'publication' as const }]
                  : d.metadata.dates,
            },
          }
        : d,
    );
    this.write(rows);
    const changed = rows.find((d) => d.id === id);
    if (changed) notifyDatasetStatus(changed, status, actor);
  }

  async remove(id: string, actor?: Actor) {
    const rows = this.read();
    const gone = rows.find((d) => d.id === id);
    this.write(rows.filter((d) => d.id !== id));
    if (gone) notifyDatasetRemoved(gone, actor);
  }

  async reset() {
    this.write(structuredClone(SEED_DATASETS));
  }

  async loadSynthetic(n: number) {
    const existing = this.read().filter((d) => !d.id.startsWith('00000000-0000-4000-9000-'));
    this.write([...existing, ...syntheticDatasets(n)]);
  }
}

export const datasetRepository: DatasetRepository = new LocalStorageRepository();
