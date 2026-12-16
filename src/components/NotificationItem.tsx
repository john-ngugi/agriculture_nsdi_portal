import { useNavigate } from 'react-router-dom';
import { Button, Tag } from '@carbon/react';
import { useAuth } from '../auth';
import { notificationRepository } from '../db/notifications';
import { CATEGORIES, type InboxItem } from '../types/notifications';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** One message in the bell panel (compact) or the inbox */
export default function NotificationItem({ item, compact = false, onOpen }: { item: InboxItem; compact?: boolean; onOpen?: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  if (!user) return null;
  const setRead = (read: boolean) => notificationRepository.setRead([item.id], read).catch(() => {});

  return (
    <li className={`notif${item.read ? '' : ' notif--unread'}`}>
      <button
        type="button"
        className="notif__main"
        onClick={() => {
          setRead(true);
          onOpen?.();
          if (item.link) navigate(item.link);
          else if (compact) navigate('/notifications'); // the panel shortens long messages
        }}
      >
        <span className="notif__meta">
          {!item.read && <span className="cds--visually-hidden">Unread. </span>}
          {when(item.at)}
        </span>
        <span className="notif__title">{item.title}</span>
        {item.body && <span className={compact ? 'notif__body notif__body--clamp' : 'notif__body'}>{item.body}</span>}
      </button>
      {!compact && (
        <div className="notif__side">
          <span className="tag-row">
            {item.important && <Tag type="red" size="sm">Important</Tag>}
            <Tag type={CATEGORIES[item.category].tag} size="sm">{CATEGORIES[item.category].label}</Tag>
          </span>
          <Button kind="ghost" size="sm" onClick={() => setRead(!item.read)}>{item.read ? 'Mark as unread' : 'Mark as read'}</Button>
        </div>
      )}
    </li>
  );
}
