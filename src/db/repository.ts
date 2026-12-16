/**
 * Data-access layer. The UI only talks to the `DatasetRepository` interface; the records live in
 * PostGIS behind the API in backend/. The server decides who made a change from the session.
 */
import type { DatasetRecord, PublicationStatus } from '../types/iso19115';
import type { DataType } from '../lib/services';
import { api, ApiError } from './http';
import { NOTIFICATIONS_CHANGED } from './notifications';

export interface DatasetQuery {
  text?: string;
  /** Source (upload) format — kept for ingest audits */
  format?: string;
  /** raster | vector — how the dataset is served after ingest */
  dataType?: DataType;
  topic?: string;
  publication?: PublicationStatus;
  licence?: string;
}

export interface DatasetRepository {
  list(query?: DatasetQuery): Promise<DatasetRecord[]>;
  get(id: string): Promise<DatasetRecord | undefined>;
  create(record: DatasetRecord, files: File[]): Promise<DatasetRecord>;
  updateStatus(id: string, status: PublicationStatus): Promise<void>;
  remove(id: string): Promise<void>;
  /** Demo mode only */
  reset(): Promise<void>;
  /** Demo mode only: add N synthetic records to test the UI at scale */
  loadSynthetic(n: number): Promise<void>;
}

export const DATASETS_CHANGED = 'kadh:db-changed';

function changed() {
  window.dispatchEvent(new Event(DATASETS_CHANGED));
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED)); // most changes also notify someone
}

class HttpDatasetRepository implements DatasetRepository {
  list(q: DatasetQuery = {}) {
    const params = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1]));
    return api<DatasetRecord[]>(`/datasets?${params}`);
  }

  async get(id: string) {
    try {
      return await api<DatasetRecord>(`/datasets/${encodeURIComponent(id)}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return undefined;
      throw e;
    }
  }

  async create(record: DatasetRecord, files: File[]) {
    const body = new FormData();
    body.append('record', JSON.stringify(record));
    files.forEach((f) => body.append('files', f));
    const saved = await api<DatasetRecord>('/datasets', { method: 'POST', body });
    changed();
    return saved;
  }

  async updateStatus(id: string, status: PublicationStatus) {
    await api(`/datasets/${id}/status`, { method: 'PATCH', body: { status } });
    changed();
  }

  async remove(id: string) {
    await api(`/datasets/${id}`, { method: 'DELETE' });
    changed();
  }

  async reset() {
    await api('/demo/reset', { method: 'POST' });
    changed();
  }

  async loadSynthetic(n: number) {
    await api(`/demo/synthetic?n=${n}`, { method: 'POST' });
    changed();
  }
}

export const datasetRepository: DatasetRepository = new HttpDatasetRepository();
