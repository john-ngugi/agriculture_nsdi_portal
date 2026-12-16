/**
 * The signed-in user's messages. Events are raised and their audiences checked
 * by the server (backend/app/notify.py).
 */
import type { Announcement, InboxItem, Preferences } from '../types/notifications';
import { api } from './http';

export const NOTIFICATIONS_CHANGED = 'kadh:notifications-changed';
const changed = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

export type AnnouncementInput = Pick<Announcement, 'type' | 'title' | 'body' | 'link' | 'audience' | 'important'>;

export const notificationRepository = {
  inbox: () => api<InboxItem[]>('/notifications'),

  async setRead(ids: string[], read: boolean) {
    await api('/notifications/read', { method: 'PUT', body: { ids, read } });
    changed();
  },

  preferences: () => api<Preferences>('/notifications/preferences'),

  async setPreferences(p: Preferences) {
    await api('/notifications/preferences', { method: 'PUT', body: p });
    changed();
  },

  // ---------- announcements (admins): draft → scheduled / live → withdrawn ----------
  announcements: () => api<Announcement[]>('/announcements'),

  /** Create or edit a draft; pass `publishAt` to send it (now or later). */
  async saveAnnouncement(input: AnnouncementInput, opts: { id?: string; publishAt?: string } = {}): Promise<Announcement> {
    const a = await api<Announcement>(opts.id ? `/announcements/${opts.id}` : '/announcements', {
      method: opts.id ? 'PUT' : 'POST', body: { ...input, publishAt: opts.publishAt },
    });
    changed();
    return a;
  },

  async withdrawAnnouncement(id: string) {
    await api(`/announcements/${id}/withdraw`, { method: 'POST' });
    changed();
  },
};
