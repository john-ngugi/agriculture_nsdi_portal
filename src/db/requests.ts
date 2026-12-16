/**
 * Raw-data requests. The allowed steps, who may take them and who is notified
 * are decided by the server (backend/app/routes_requests.py).
 */
import type { DataRequest, RequestStatus } from '../types/requests';
import { OPEN_STATUSES } from '../types/requests';
import { api } from './http';
import { NOTIFICATIONS_CHANGED } from './notifications';

export const REQUESTS_CHANGED = 'kadh:requests-changed';

function changed() {
  window.dispatchEvent(new Event(REQUESTS_CHANGED));
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
}

/** What the requester fills in; the server adds who is asking and the data owner */
export type DataRequestInput = Pick<
  DataRequest, 'datasetId' | 'purposeCategory' | 'purpose' | 'projectTitle' | 'area' | 'format' | 'neededBy' | 'acceptedTerms'
> & { requester: Pick<DataRequest['requester'], 'organisation' | 'position' | 'phone'> };

export const requestRepository = {
  async create(input: DataRequestInput): Promise<DataRequest> {
    const req = await api<DataRequest>('/requests', { method: 'POST', body: input });
    changed();
    return req;
  },

  mine: () => api<DataRequest[]>('/requests/mine'),

  /** Requests the signed-in user can act on as data owner, or as superadmin */
  inbox: () => api<DataRequest[]>('/requests/inbox'),

  async openCount(): Promise<number> {
    return (await this.inbox()).filter((r) => r.status === 'submitted' || r.status === 'inReview').length;
  },

  /** The signed-in user's open request for this dataset, if any */
  async openFor(datasetId: string): Promise<DataRequest | undefined> {
    return (await this.mine()).find((r) => r.datasetId === datasetId && OPEN_STATUSES.includes(r.status));
  },

  async transition(id: string, to: RequestStatus, note?: string): Promise<DataRequest> {
    const req = await api<DataRequest>(`/requests/${id}/transition`, { method: 'POST', body: { status: to, note: note?.trim() || undefined } });
    changed();
    return req;
  },

  /** Sends the data: the attached extract, or the stored upload when the whole dataset was requested */
  async deliver(id: string, note?: string, file?: File): Promise<DataRequest> {
    const body = new FormData();
    body.append('note', note?.trim() ?? '');
    if (file) body.append('file', file);
    const req = await api<DataRequest>(`/requests/${id}/deliver`, { method: 'POST', body });
    changed();
    return req;
  },
};
