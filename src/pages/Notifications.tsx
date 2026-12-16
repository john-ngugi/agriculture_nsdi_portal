import { useEffect, useState } from 'react';
import { Button, Dropdown, InlineNotification, Loading, Pagination, Tab, TabList, TabPanel, TabPanels, Tabs, Toggle } from '@carbon/react';
import { useAuth } from '../auth';
import { hasRole } from '../types/auth';
import { CATEGORIES, KEEP_VIEWED_DAYS, type Category, type Preferences } from '../types/notifications';
import { notificationRepository } from '../db/notifications';
import { useNotifications } from '../db/useNotifications';
import NotificationItem from '../components/NotificationItem';
import Announcements from '../components/Announcements';

const FILTERS = [
  { id: 'all', label: 'All messages' },
  { id: 'unread', label: 'Unread' },
  ...Object.entries(CATEGORIES).map(([id, c]) => ({ id, label: c.label })),
];

export default function Notifications() {
  const { user } = useAuth();
  if (!user) return null;
  const canAnnounce = hasRole(user, 'admin');
  return (
    <>
      <div className="page-header">
        <h1>Notifications</h1>
        <p>New datasets, changes to Agric CoP, and progress on your reviews and data requests. Viewed messages are kept here for {KEEP_VIEWED_DAYS} days.</p>
      </div>
      <Tabs>
        <TabList aria-label="Notification sections">
          <Tab>Inbox</Tab>
          <Tab>Preferences</Tab>
          {canAnnounce ? <Tab>Announcements</Tab> : null}
        </TabList>
        <TabPanels>
          <TabPanel><Inbox /></TabPanel>
          <TabPanel><PreferencesForm /></TabPanel>
          {canAnnounce ? <TabPanel><Announcements /></TabPanel> : null}
        </TabPanels>
      </Tabs>
    </>
  );
}

function Inbox() {
  const { items, unread } = useNotifications();
  const [filter, setFilter] = useState(FILTERS[0]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const shown = items.filter((n) => filter.id === 'all' || (filter.id === 'unread' ? !n.read : n.category === filter.id));
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / pageSize)));

  return (
    <div className="notif-inbox">
      <div className="notif-toolbar">
        <Dropdown id="notif-filter" titleText="Show" hideLabel label="Show" items={FILTERS} itemToString={(i) => i?.label ?? ''}
          selectedItem={filter} onChange={({ selectedItem }) => { setFilter(selectedItem ?? FILTERS[0]); setPage(1); }} />
        <span className="notif-toolbar__count" aria-live="polite">{unread} unread</span>
        <Button kind="ghost" size="md" disabled={!unread}
          onClick={() => notificationRepository.setRead(items.filter((n) => !n.read).map((n) => n.id), true).catch(() => {})}>
          Mark all as read
        </Button>
      </div>
      {shown.length ? (
        <>
          <ul className="notif-list">
            {shown.slice((current - 1) * pageSize, current * pageSize).map((n) => <NotificationItem key={n.id} item={n} />)}
          </ul>
          {shown.length > 10 && (
            <Pagination page={current} pageSize={pageSize} pageSizes={[10, 25, 50]} totalItems={shown.length}
              onChange={(p) => { setPage(p.page); setPageSize(p.pageSize); }} />
          )}
        </>
      ) : (
        <p className="notif-empty">{filter.id === 'all' ? 'No messages yet.' : 'No messages match this filter.'}</p>
      )}
    </div>
  );
}

function PreferencesForm() {
  const [prefs, setPrefs] = useState<Preferences>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    notificationRepository.preferences().then(setPrefs, (e: Error) => setError(e.message));
  }, []);
  if (!prefs) return error ? <InlineNotification kind="error" lowContrast hideCloseButton title={error} /> : <Loading withOverlay={false} />;
  return (
    <div className="form-panel">
      <div>
        <h2 className="section-title">What you're notified about</h2>
        <p className="section-desc">Changes are saved straight away. Announcements marked important are always delivered.</p>
      </div>
      {error && <InlineNotification kind="error" lowContrast hideCloseButton title={error} />}
      {(Object.keys(CATEGORIES) as Category[]).map((c) => (
        <div key={c}>
          <Toggle id={`pref-${c}`} labelText={CATEGORIES[c].label} labelA="Off" labelB="On" toggled={prefs[c]}
            onToggle={(on) => {
              const next = { ...prefs, [c]: on };
              setPrefs(next);
              setError(undefined);
              notificationRepository.setPreferences(next).catch((e: Error) => {
                setPrefs(prefs); // not saved: show the real setting again
                setError(e.message);
              });
            }} />
          <p className="iso-ref">{CATEGORIES[c].description}</p>
        </div>
      ))}
    </div>
  );
}
