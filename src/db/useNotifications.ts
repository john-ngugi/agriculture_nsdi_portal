import { useEffect, useState } from 'react';
import { useAuth } from '../auth';
import type { InboxItem } from '../types/notifications';
import { NOTIFICATIONS_CHANGED, notificationRepository } from './notifications';

/** The signed-in user's inbox, kept current across this tab, other tabs and scheduled announcements. */
export function useNotifications() {
  const { user } = useAuth();
  const [items, setItems] = useState<InboxItem[]>([]);

  useEffect(() => {
    const load = () => setItems(user ? notificationRepository.inbox(user) : []);
    load();
    window.addEventListener(NOTIFICATIONS_CHANGED, load);
    window.addEventListener('storage', load); // changes made in another tab
    const t = window.setInterval(load, 30_000); // scheduled announcements becoming due
    return () => {
      window.removeEventListener(NOTIFICATIONS_CHANGED, load);
      window.removeEventListener('storage', load);
      window.clearInterval(t);
    };
  }, [user]);

  return { items, unread: items.filter((n) => !n.read).length };
}
