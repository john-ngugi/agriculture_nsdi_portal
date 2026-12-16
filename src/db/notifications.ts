/**
 * The signed-in user's messages. Events are raised and their audiences checked
 * by the server (backend/app/notify.py).
 */
import type { Announcement, InboxItem, Preferences } from '../types/notifications';
import { api } from './http';

export const NOTIFICATIONS_CHANGED = 'kadh:notifications-changed';
const changed = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

export type AnnouncementInput = Pick<Announcement, 'type' | 'title' | 'body' | 'link' | 'important'>;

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

  // ---------- an organisation's announcements (its administrators): draft → scheduled / live → withdrawn ----------
  announcements: (organisationId: string) => api<Announcement[]>(`/organisations/${organisationId}/announcements`),

  /** Create or edit a draft; pass `publishAt` to send it (now or later). */
  async saveAnnouncement(organisationId: string, input: AnnouncementInput, opts: { id?: string; publishAt?: string } = {}): Promise<Announcement> {
    const url = `/organisations/${organisationId}/announcements`;
    const a = await api<Announcement>(opts.id ? `${url}/${opts.id}` : url, {
      method: opts.id ? 'PUT' : 'POST', body: { ...input, publishAt: opts.publishAt },
    });
    changed();
    return a;
  },

  async withdrawAnnouncement(organisationId: string, id: string) {
    await api(`/organisations/${organisationId}/announcements/${id}/withdraw`, { method: 'POST' });
    changed();
  },
};
