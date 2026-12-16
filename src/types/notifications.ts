/**
 * Messages and notifications.
 *
 *   platform event (automatic) ──┐
 *                                ├─→ audience rule → store → each user's preferences → inbox / bell
 *   organisation's announcement ─┘
 *
 * Each notification is stored once with an audience; who sees it is worked out
 * when a user opens their inbox. Read state and preferences are kept per user.
 */
import type { Role } from './auth';

export const CATEGORIES = {
  announcement: { label: 'Organisation announcements', tag: 'purple', description: 'Messages from the administrators of your organisation.' },
  dataset: { label: 'Platform updates', tag: 'teal', description: 'Automatic: new and removed datasets, and new organisations.' },
  review: { label: 'Reviews and membership', tag: 'blue', description: 'Datasets and people waiting for approval, and decisions about yours.' },
  request: { label: 'Data requests', tag: 'cyan', description: 'New requests for your data, and progress on requests you have made.' },
} as const;
export type Category = keyof typeof CATEGORIES;

export type Audience =
  | { kind: 'everyone' }
  | { kind: 'role'; min: Role }
  | { kind: 'user'; id: string }
  /** The uploader, or data providers in the custodian organisation */
  | { kind: 'dataOwner'; organisation: string; ownerId?: string }
  | { kind: 'orgAdmin'; organisation: string };

export interface AppNotification {
  id: string;
  at: string;
  category: Category;
  title: string;
  body?: string;
  /** In-app path opened when the notification is clicked */
  link?: string;
  /** Anyone matching one of these receives it… */
  audience: Audience[];
  /** …unless they match one of these (e.g. the person who did it) */
  except?: Audience[];
  /** Delivered even if the user has muted the category */
  important?: boolean;
}

export const ANNOUNCEMENT_TYPES = ['News', 'Event', 'Notice'] as const;

/** Written by an organisational admin, for the members of that organisation */
export interface Announcement {
  id: string;
  type: (typeof ANNOUNCEMENT_TYPES)[number];
  title: string;
  body: string;
  link?: string;
  important: boolean;
  status: 'draft' | 'published' | 'withdrawn';
  /** When it appears in inboxes; in the future = scheduled */
  publishAt?: string;
  createdBy: string;
  updatedAt: string;
}

export type AnnouncementState = 'draft' | 'scheduled' | 'live' | 'withdrawn';
export const announcementState = (a: Announcement): AnnouncementState =>
  a.status !== 'published' ? a.status : a.publishAt && a.publishAt > new Date().toISOString() ? 'scheduled' : 'live';

export type Preferences = Record<Category, boolean>;
export const DEFAULT_PREFERENCES: Preferences = { announcement: true, dataset: true, review: true, request: true };

/** Viewed messages leave the bell straight away and the Notifications page after this many days */
export const KEEP_VIEWED_DAYS = 30;

/** What a user sees: the notification plus their own read state */
export type InboxItem = AppNotification & { read: boolean };
