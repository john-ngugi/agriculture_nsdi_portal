/**
 * Raw-data requests: a user asks the data owner (custodian) for the underlying
 * data behind a published dataset. The request moves through a simple pipeline
 * that both sides can follow.
 */

export type RequestStatus =
  | 'submitted' // waiting for the data owner
  | 'inReview' // owner is looking at it
  | 'moreInfo' // owner asked the requester a question
  | 'approved' // approved, data being prepared
  | 'rejected' // declined (final)
  | 'fulfilled' // data delivered (final)
  | 'withdrawn'; // cancelled by the requester (final)

export const REQUEST_STATUS: Record<RequestStatus, { label: string; tag: 'blue' | 'purple' | 'warm-gray' | 'teal' | 'red' | 'green' | 'gray' }> = {
  submitted: { label: 'Submitted', tag: 'blue' },
  inReview: { label: 'In review', tag: 'purple' },
  moreInfo: { label: 'More info needed', tag: 'warm-gray' },
  approved: { label: 'Approved', tag: 'teal' },
  rejected: { label: 'Declined', tag: 'red' },
  fulfilled: { label: 'Data delivered', tag: 'green' },
  withdrawn: { label: 'Withdrawn', tag: 'gray' },
};

export const OPEN_STATUSES: RequestStatus[] = ['submitted', 'inReview', 'moreInfo', 'approved'];

export const PURPOSE_CATEGORIES = [
  'Research / academic',
  'Government policy or planning',
  'Extension services / farmer support',
  'Humanitarian or development programme',
  'Commercial / private sector',
  'Education / training',
  'Other',
] as const;

export interface RequesterDetails {
  userId: string;
  name: string;
  organisation: string;
  position?: string;
  email: string;
  phone?: string;
}

export interface RequestEvent {
  at: string;
  status: RequestStatus;
  /** Who acted: requester or owner name */
  by: string;
  note?: string;
}

export interface DataRequest {
  id: string;
  /** Human-friendly reference, e.g. DR-2026-0004 */
  reference: string;
  datasetId: string;
  datasetTitle: string;
  /** Data owner contact the request is shared with */
  custodian: { organisation: string; name?: string; email: string };
  ownerId?: string;
  requester: RequesterDetails;
  purposeCategory: string;
  purpose: string;
  projectTitle?: string;
  area: { scope: 'all' } | { scope: 'counties'; counties: string[] };
  format: string;
  neededBy?: string;
  acceptedTerms: boolean;
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
  history: RequestEvent[];
  /** Set when fulfilled */
  delivery?: { url: string; expiresAt: string };
}
