/**
 * Mock store for raw-data requests (localStorage). In production this is a
 * backend table plus notifications (email to the data owner on submit, to the
 * requester on each decision) and a signed, expiring download link on delivery.
 */
import type { DataRequest, RequestStatus } from '../types/requests';
import { OPEN_STATUSES } from '../types/requests';
import type { User } from '../types/auth';
import { hasRole } from '../types/auth';
import { datasetRepository } from './repository';
import { notifyRequest } from './notifications';
import { OGC_BASE } from '../lib/services';

const KEY = 'kadh.mockdb.requests.v1';
export const REQUESTS_CHANGED = 'kadh:requests-changed';
const delay = (ms = 200) => new Promise((r) => setTimeout(r, ms));

/** Allowed moves through the pipeline */
const TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  submitted: ['inReview', 'moreInfo', 'approved', 'rejected', 'withdrawn'],
  inReview: ['moreInfo', 'approved', 'rejected', 'withdrawn'],
  moreInfo: ['inReview', 'rejected', 'withdrawn'],
  approved: ['fulfilled', 'withdrawn'],
  rejected: [],
  fulfilled: [],
  withdrawn: [],
};

// A few example requests so the inbox and tracking views have content
const SEED: DataRequest[] = [
  {
    id: 'req-seed-1', reference: 'DR-2026-0001',
    datasetId: '00000000-0000-4000-8000-000000000005', datasetTitle: 'Nakuru Sentinel-2 Mosaic Q1 2026',
    custodian: { organisation: 'Environmental Monitoring Centre (sample)', name: 'M. Chebet', email: 'eo@env.example.ke' },
    requester: { userId: 'user-4', name: 'Demo Data User', organisation: 'University Research Group (sample)', position: 'Researcher', email: 'viewer@datahub.example.ke' },
    purposeCategory: 'Research / academic',
    purpose: 'MSc thesis on smallholder maize yield estimation using Sentinel-2 surface reflectance in Nakuru County.',
    projectTitle: 'Maize yield estimation from Sentinel-2', area: { scope: 'counties', counties: ['Nakuru'] },
    format: 'Cloud Optimized GeoTIFF', neededBy: '2027-01-31', acceptedTerms: true,
    status: 'submitted', createdAt: '2026-12-08T09:12:00Z', updatedAt: '2026-12-08T09:12:00Z',
    history: [{ at: '2026-12-08T09:12:00Z', status: 'submitted', by: 'Demo Data User' }],
  },
  {
    id: 'req-seed-2', reference: 'DR-2026-0002',
    datasetId: '00000000-0000-4000-8000-000000000003', datasetTitle: 'Meru County Land Use / Land Cover 2025',
    custodian: { organisation: 'Environmental Monitoring Centre (sample)', name: 'M. Chebet', email: 'eo@env.example.ke' },
    requester: { userId: 'user-4', name: 'Demo Data User', organisation: 'University Research Group (sample)', position: 'Researcher', email: 'viewer@datahub.example.ke' },
    purposeCategory: 'Extension services / farmer support',
    purpose: 'Targeting coffee extension visits in Meru by identifying smallholder cropland near forest margins.',
    area: { scope: 'all' }, format: 'Cloud Optimized GeoTIFF', acceptedTerms: true,
    status: 'moreInfo', createdAt: '2026-11-28T14:30:00Z', updatedAt: '2026-12-02T08:05:00Z',
    history: [
      { at: '2026-11-28T14:30:00Z', status: 'submitted', by: 'Demo Data User' },
      { at: '2026-12-01T10:00:00Z', status: 'inReview', by: 'M. Chebet' },
      { at: '2026-12-02T08:05:00Z', status: 'moreInfo', by: 'M. Chebet', note: 'Which extension programme is this for, and will the derived maps be shared publicly?' },
    ],
  },
  {
    id: 'req-seed-3', reference: 'DR-2026-0003',
    datasetId: '00000000-0000-4000-8000-000000000008', datasetTitle: 'Rangeland Condition Index 2026',
    custodian: { organisation: 'Environmental Monitoring Centre (sample)', name: 'M. Chebet', email: 'eo@env.example.ke' },
    requester: { userId: 'user-4', name: 'Demo Data User', organisation: 'University Research Group (sample)', position: 'Researcher', email: 'viewer@datahub.example.ke' },
    purposeCategory: 'Humanitarian or development programme',
    purpose: 'Drought early-warning bulletins for pastoralist communities in Marsabit and Isiolo.',
    area: { scope: 'counties', counties: ['Marsabit', 'Isiolo'] }, format: 'Cloud Optimized GeoTIFF', acceptedTerms: true,
    status: 'fulfilled', createdAt: '2026-10-14T07:45:00Z', updatedAt: '2026-10-20T12:00:00Z',
    history: [
      { at: '2026-10-14T07:45:00Z', status: 'submitted', by: 'Demo Data User' },
      { at: '2026-10-15T09:20:00Z', status: 'approved', by: 'M. Chebet', note: 'Approved for non-commercial early-warning use. Please credit the Environmental Monitoring Centre.' },
      { at: '2026-10-20T12:00:00Z', status: 'fulfilled', by: 'M. Chebet', note: 'Clipped to Marsabit and Isiolo.' },
    ],
    delivery: { url: `${OGC_BASE}/downloads/DR-2026-0003.zip`, expiresAt: '2027-01-20T12:00:00Z' },
  },
];

function read(): DataRequest[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DataRequest[];
  } catch {
    /* fall back to seed */
  }
  write(SEED, false);
  return structuredClone(SEED);
}

function write(rows: DataRequest[], notify = true) {
  try {
    localStorage.setItem(KEY, JSON.stringify(rows));
  } catch {
    /* ignore */
  }
  if (notify) window.dispatchEvent(new Event(REQUESTS_CHANGED));
}

/** Can this user act as the data owner for a dataset? (uploader, same custodian organisation, or steward/admin) */
async function ownsDataset(user: User, req: DataRequest): Promise<boolean> {
  if (hasRole(user, 'steward')) return true;
  if (!hasRole(user, 'publisher')) return false;
  if (req.ownerId && req.ownerId === user.id) return true;
  return req.custodian.organisation === user.organisation;
}

export const requestRepository = {
  async create(input: Omit<DataRequest, 'id' | 'reference' | 'status' | 'createdAt' | 'updatedAt' | 'history'>): Promise<DataRequest> {
    await delay(500);
    const rows = read();
    const now = new Date().toISOString();
    const year = now.slice(0, 4);
    const n = rows.filter((r) => r.reference.startsWith(`DR-${year}-`)).length + 1;
    const req: DataRequest = {
      ...input,
      id: crypto.randomUUID(),
      reference: `DR-${year}-${String(n).padStart(4, '0')}`,
      status: 'submitted',
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, status: 'submitted', by: input.requester.name, note: `Shared with ${input.custodian.organisation} (${input.custodian.email}).` }],
    };
    write([req, ...rows]);
    notifyRequest(req, { id: req.requester.userId, name: req.requester.name });
    return req;
  },

  async mine(userId: string): Promise<DataRequest[]> {
    await delay(120);
    return read().filter((r) => r.requester.userId === userId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  /** Requests this user can act on as data owner / steward */
  async inbox(user: User): Promise<DataRequest[]> {
    await delay(120);
    const out: DataRequest[] = [];
    for (const r of read()) if (await ownsDataset(user, r)) out.push(r);
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async openCount(user: User): Promise<number> {
    return (await this.inbox(user)).filter((r) => r.status === 'submitted' || r.status === 'inReview').length;
  },

  /** Has this user already got an open request for this dataset? */
  async openFor(userId: string, datasetId: string): Promise<DataRequest | undefined> {
    return read().find((r) => r.requester.userId === userId && r.datasetId === datasetId && OPEN_STATUSES.includes(r.status));
  },

  async transition(id: string, to: RequestStatus, actor: User, note?: string): Promise<DataRequest> {
    await delay(300);
    const rows = read();
    const req = rows.find((r) => r.id === id);
    if (!req) throw new Error('Request not found.');
    if (!TRANSITIONS[req.status].includes(to)) throw new Error(`Can't move a request from "${req.status}" to "${to}".`);
    const isRequester = req.requester.userId === actor.id;
    const requesterMoves: RequestStatus[] = ['withdrawn', 'inReview']; // inReview = answering "more info"
    if (isRequester ? !requesterMoves.includes(to) : !(await ownsDataset(actor, req))) {
      throw new Error("You don't have permission to do that.");
    }
    if ((to === 'rejected' || to === 'moreInfo') && !note?.trim()) throw new Error('Please add a note for the requester.');
    const now = new Date().toISOString();
    req.status = to;
    req.updatedAt = now;
    req.history.push({ at: now, status: to, by: actor.name, note: note?.trim() || undefined });
    if (to === 'fulfilled') {
      req.delivery = {
        url: `${OGC_BASE}/downloads/${req.reference}.zip`,
        expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
      };
    }
    write(rows);
    notifyRequest(req, actor, note?.trim());
    return req;
  },

  /** Dataset still exists? (requests outlive deleted datasets) */
  async datasetExists(id: string) {
    return !!(await datasetRepository.get(id));
  },
};
