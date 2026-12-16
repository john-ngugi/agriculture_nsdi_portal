import { useEffect, useState } from 'react';
import { useAuth } from '../auth';
import type { InboxItem } from '../types/notifications';
import { NOTIFICATIONS_CHANGED, notificationRepository } from './notifications';

/** The signed-in user's inbox, refreshed after their own changes and every 30 s for everyone else's. */
export function useNotifications() {
  const { user } = useAuth();
  const [items, setItems] = useState<InboxItem[]>([]);
  const userId = user?.id;

  useEffect(() => {
    let active = true;
    const load = () => {
      if (!userId) return setItems([]);
      notificationRepository.inbox().then((rows) => active && setItems(rows), () => {});
    };
    load();
    window.addEventListener(NOTIFICATIONS_CHANGED, load);
    const t = window.setInterval(load, 30_000);
    return () => {
      active = false;
      window.removeEventListener(NOTIFICATIONS_CHANGED, load);
      window.clearInterval(t);
    };
  }, [userId]);

  return { items, unread: items.filter((n) => !n.read).length };
}
