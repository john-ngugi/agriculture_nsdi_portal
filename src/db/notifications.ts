/**
 * Mock notification store (localStorage). In production: an events table, a
 * worker that also sends email, and server-side audience checks — here the
 * filtering runs in the browser, so it is not a security boundary.
 */
import type { DatasetRecord, PublicationStatus } from '../types/iso19115';
import type { DataRequest } from '../types/requests';
import { hasRole, type User } from '../types/auth';
import {
  AUDIENCE_OPTIONS, DEFAULT_PREFERENCES, KEEP_VIEWED_DAYS, announcementState, type Announcement, type AppNotification, type Audience,
  type InboxItem, type Preferences,
} from '../types/notifications';

const EVENTS = 'kadh.mockdb.notifications.v1';
const ANNOUNCEMENTS = 'kadh.mockdb.announcements.v1';
const READS = 'kadh.mockdb.notification-reads.v1';
const PREFS = 'kadh.mockdb.notification-prefs.v1';
export const NOTIFICATIONS_CHANGED = 'kadh:notifications-changed';
const MAX_EVENTS = 500;

export type Actor = Pick<User, 'id' | 'name'>;

const SEED_EVENTS: AppNotification[] = [
  {
    id: 'ntf-seed-1', at: '2026-12-08T09:12:00Z', category: 'request', title: 'New data request DR-2026-0001',
    body: 'Demo Data User asked for “Nakuru Sentinel-2 Mosaic Q1 2026”.', link: '/requests',
    audience: [{ kind: 'dataOwner', organisation: 'Environmental Monitoring Centre (sample)' }, { kind: 'role', min: 'steward' }],
  },
  {
    id: 'ntf-seed-2', at: '2026-12-02T08:05:00Z', category: 'request', title: 'DR-2026-0002: more information needed',
    body: 'Which extension programme is this for, and will the derived maps be shared publicly?', link: '/account?tab=requests',
    audience: [{ kind: 'user', id: 'user-4' }],
  },
  {
    id: 'ntf-seed-3', at: '2026-10-04T13:30:00Z', category: 'dataset', title: 'New dataset: Coastal Mangrove Extent',
    body: 'Published by Environmental Monitoring Centre (sample).', link: '/datasets/00000000-0000-4000-8000-000000000010',
    audience: [{ kind: 'everyone' }],
  },
];

const SEED_ANNOUNCEMENTS: Announcement[] = [
  {
    id: 'ann-seed-1', type: 'New feature', title: 'You can now request raw data',
    body: 'Open any published dataset and choose “Request raw data”. Your request goes to the data owner, and you can follow it under Account → Data requests.',
    link: '/catalogue', audience: 'everyone', important: false, status: 'published', publishAt: '2026-12-14T12:00:00Z',
    createdBy: 'Demo Administrator', updatedAt: '2026-12-14T12:00:00Z',
  },
];

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore quota / private mode */
  }
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
}

// ---------- 1. events in ----------
function emit(...items: Omit<AppNotification, 'id' | 'at'>[]) {
  const at = new Date().toISOString();
  const rows = items.map((n): AppNotification => ({ ...n, id: crypto.randomUUID(), at }));
  save(EVENTS, [...rows, ...load(EVENTS, SEED_EVENTS)].slice(0, MAX_EVENTS));
}

const STEWARDS: Audience = { kind: 'role', min: 'steward' };
const me = (a?: Actor): Audience[] => (a ? [{ kind: 'user', id: a.id }] : []);

/** A dataset was submitted, published, rejected */
export function notifyDatasetStatus(d: DatasetRecord, status: PublicationStatus, actor?: Actor) {
  const title = d.metadata.title;
  const organisation = d.metadata.pointOfContact.organisationName;
  const owner: Audience = { kind: 'dataOwner', organisation, ownerId: d.ownerId };
  const link = `/datasets/${d.id}`;
  const by = actor ? ` by ${actor.name}` : '';
  if (status === 'pendingReview') {
    emit({ category: 'review', title: `Ready for review: ${title}`, body: `Submitted${by}.`, link, audience: [STEWARDS], except: me(actor) });
  } else if (status === 'published') {
    emit(
      { category: 'review', title: `Your dataset was published: ${title}`, body: `Approved${by}. Its services are now available.`, link, audience: [owner], except: me(actor) },
      // owners already get the message above
      { category: 'dataset', title: `New dataset: ${title}`, body: `Published by ${organisation}.`, link, audience: [{ kind: 'everyone' }], except: [owner, ...me(actor)] },
    );
  } else if (status === 'rejected') {
    emit({ category: 'review', title: `Your dataset was not approved: ${title}`, body: `Reviewed${by}. You can correct it and submit it again.`, link, audience: [owner], except: me(actor) });
  }
}

/** Only published datasets are announced; nobody was told about drafts */
export function notifyDatasetRemoved(d: DatasetRecord, actor?: Actor) {
  if (d.publication !== 'published') return;
  emit({
    category: 'dataset', title: `Dataset removed: ${d.metadata.title}`,
    body: 'It is no longer in the catalogue and its services have been switched off.', link: '/catalogue',
    audience: [{ kind: 'everyone' }], except: me(actor),
  });
}

/** A raw-data request was created or moved along its pipeline */
export function notifyRequest(r: DataRequest, actor: Actor, note?: string) {
  if (actor.id === r.requester.userId) {
    const title = {
      submitted: `New data request ${r.reference}`,
      inReview: `${r.reference}: the requester replied`,
      withdrawn: `${r.reference} was withdrawn`,
    }[r.status as string];
    if (!title) return;
    emit({
      category: 'request', title,
      body: r.status === 'inReview' && note ? note : `${r.requester.name} — “${r.datasetTitle}”.`, link: '/requests',
      audience: [{ kind: 'dataOwner', organisation: r.custodian.organisation, ownerId: r.ownerId }, STEWARDS], except: me(actor),
    });
    return;
  }
  const outcome = {
    inReview: 'is being reviewed', moreInfo: 'more information needed', approved: 'was approved',
    rejected: 'was declined', fulfilled: 'your data is ready',
  }[r.status as string];
  if (!outcome) return;
  const sep = r.status === 'moreInfo' || r.status === 'fulfilled' ? ': ' : ' ';
  emit({
    category: 'request', title: `${r.reference}${sep}${outcome}`, body: note || `“${r.datasetTitle}”`,
    link: '/account?tab=requests', audience: [{ kind: 'user', id: r.requester.userId }],
  });
}

// ---------- 2. who receives it ----------
function matches(a: Audience, u: User): boolean {
  switch (a.kind) {
    case 'everyone': return true;
    case 'role': return hasRole(u, a.min);
    case 'user': return u.id === a.id;
    case 'dataOwner': return (!!a.ownerId && a.ownerId === u.id) || (hasRole(u, 'publisher') && u.organisation === a.organisation);
  }
}

const fromAnnouncement = (a: Announcement): AppNotification => ({
  id: a.id, at: a.publishAt ?? a.updatedAt, category: 'announcement', title: a.title, body: a.body, link: a.link,
  audience: [AUDIENCE_OPTIONS[a.audience].audience], important: a.important,
});

/** Per user: message id → when they viewed it */
type Reads = Record<string, Record<string, string>>;
function reads(): Reads {
  const now = new Date().toISOString();
  // earlier versions stored a plain list of ids without dates
  return Object.fromEntries(Object.entries(load<Record<string, string[] | Record<string, string>>>(READS, {})).map(
    ([user, r]) => [user, Array.isArray(r) ? Object.fromEntries(r.map((id) => [id, now])) : r],
  ));
}

function requireAdmin(u: User) {
  if (!hasRole(u, 'admin')) throw new Error('Only administrators can manage announcements.');
}

export type AnnouncementInput = Pick<Announcement, 'type' | 'title' | 'body' | 'link' | 'audience' | 'important'>;

export const notificationRepository = {
  // ---------- 3. inbox ----------
  inbox(user: User): InboxItem[] {
    const prefs = this.preferences(user.id);
    const viewedAt = reads()[user.id] ?? {};
    const cutoff = new Date(Date.now() - KEEP_VIEWED_DAYS * 86400_000).toISOString();
    const events = load(EVENTS, SEED_EVENTS).filter((n) => n.at >= user.createdAt);
    const live = load(ANNOUNCEMENTS, SEED_ANNOUNCEMENTS).filter((a) => announcementState(a) === 'live').map(fromAnnouncement);
    return [...events, ...live]
      .filter((n) => n.audience.some((a) => matches(a, user)) && !n.except?.some((a) => matches(a, user)))
      .filter((n) => prefs[n.category] || n.important)
      // unread messages stay until viewed; viewed ones for KEEP_VIEWED_DAYS after that
      .filter((n) => !viewedAt[n.id] || viewedAt[n.id] >= cutoff)
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((n) => ({ ...n, read: !!viewedAt[n.id] }));
  },

  setRead(userId: string, ids: string[], read: boolean) {
    const all = reads();
    const mine = { ...all[userId] };
    const now = new Date().toISOString();
    ids.forEach((id) => {
      if (!read) delete mine[id];
      else mine[id] ??= now; // viewing again doesn't restart the 30 days
    });
    save(READS, { ...all, [userId]: mine });
  },

  preferences(userId: string): Preferences {
    return { ...DEFAULT_PREFERENCES, ...load<Record<string, Partial<Preferences>>>(PREFS, {})[userId] };
  },

  setPreferences(userId: string, p: Preferences) {
    save(PREFS, { ...load<Record<string, Preferences>>(PREFS, {}), [userId]: p });
  },

  // ---------- announcements: draft → scheduled / live → withdrawn ----------
  announcements(user: User): Announcement[] {
    if (!hasRole(user, 'admin')) return [];
    return load(ANNOUNCEMENTS, SEED_ANNOUNCEMENTS).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  /** Create or edit a draft; pass `publishAt` to send it (now or later). */
  saveAnnouncement(user: User, input: AnnouncementInput, opts: { id?: string; publishAt?: string } = {}): Announcement {
    requireAdmin(user);
    const rows = load(ANNOUNCEMENTS, SEED_ANNOUNCEMENTS);
    const existing = rows.find((a) => a.id === opts.id);
    if (existing && announcementState(existing) !== 'draft') throw new Error('Only drafts can be edited.');
    const a: Announcement = {
      ...input, id: existing?.id ?? crypto.randomUUID(), createdBy: existing?.createdBy ?? user.name,
      updatedAt: new Date().toISOString(), status: opts.publishAt ? 'published' : 'draft', publishAt: opts.publishAt,
    };
    save(ANNOUNCEMENTS, [a, ...rows.filter((x) => x.id !== a.id)]);
    // the author doesn't need an unread badge for their own message
    if (opts.publishAt) this.setRead(user.id, [a.id], true);
    return a;
  },

  withdrawAnnouncement(user: User, id: string) {
    requireAdmin(user);
    save(ANNOUNCEMENTS, load(ANNOUNCEMENTS, SEED_ANNOUNCEMENTS).map((a) =>
      a.id === id ? { ...a, status: 'withdrawn' as const, updatedAt: new Date().toISOString() } : a));
  },
};
