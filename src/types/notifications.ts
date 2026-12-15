/**
 * Messages and notifications.
 *
 *   platform event ─┐
 *                   ├─→ audience rule → store → each user's preferences → inbox / bell
 *   announcement  ──┘
 *
 * Each notification is stored once with an audience; who sees it is worked out
 * when a user opens their inbox. Read state and preferences are kept per user.
 */
import type { Role } from './auth';

export const CATEGORIES = {
  announcement: { label: 'Announcements', tag: 'purple', description: 'News, new features and planned maintenance from the Agric CoP team.' },
  dataset: { label: 'New and removed datasets', tag: 'teal', description: 'When a dataset is published to the catalogue or removed from it.' },
  review: { label: 'Dataset review', tag: 'blue', description: 'Datasets waiting for review (stewards) and decisions on your datasets (providers).' },
  request: { label: 'Data requests', tag: 'cyan', description: 'New requests for your data, and progress on requests you have made.' },
} as const;
export type Category = keyof typeof CATEGORIES;

export type Audience =
  | { kind: 'everyone' }
  | { kind: 'role'; min: Role }
  | { kind: 'user'; id: string }
  /** The uploader, or data providers in the custodian organisation */
  | { kind: 'dataOwner'; organisation: string; ownerId?: string };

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

export const ANNOUNCEMENT_TYPES = ['News', 'New feature', 'Platform change', 'Planned maintenance'] as const;

export const AUDIENCE_OPTIONS = {
  everyone: { label: 'Everyone with an account', audience: { kind: 'everyone' } },
  providers: { label: 'Data providers, stewards and admins', audience: { kind: 'role', min: 'publisher' } },
  stewards: { label: 'Stewards and admins only', audience: { kind: 'role', min: 'steward' } },
} as const satisfies Record<string, { label: string; audience: Audience }>;
export type AudienceOption = keyof typeof AUDIENCE_OPTIONS;

export interface Announcement {
  id: string;
  type: (typeof ANNOUNCEMENT_TYPES)[number];
  title: string;
  body: string;
  link?: string;
  audience: AudienceOption;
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
