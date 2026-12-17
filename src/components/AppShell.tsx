import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Button, Header, HeaderGlobalAction, HeaderGlobalBar, HeaderMenuButton, HeaderName, HeaderPanel, SideNav,
  SideNavDivider, SideNavItems, SideNavLink, SkipToContent, Tag, Theme,
} from '@carbon/react';
import {
  Asleep, Chemistry, Enterprise, CloudUpload, Dashboard, DataBase, Light, Login as LoginIcon, Logout, Map, Notification, Reset, Task, UserAvatar, UserProfile,
} from '@carbon/icons-react';
import { fetchConfig } from '../db/http';
import { datasetRepository } from '../db/repository';
import { requestRepository, REQUESTS_CHANGED } from '../db/requests';
import { notificationRepository } from '../db/notifications';
import { useNotifications } from '../db/useNotifications';
import NotificationItem from './NotificationItem';
import DangerConfirmModal from './DangerConfirmModal';
import { CARBON_THEME, useThemeMode } from '../theme';
import { useAuth } from '../auth';
import { hasRole, ROLE_INFO, type Role } from '../types/auth';

const NAV: { to: string; label: string; icon: typeof Dashboard; role?: Role; signedInOnly?: boolean }[] = [
  { to: '/', label: 'Dashboard', icon: Dashboard },
  { to: '/upload', label: 'Upload dataset', icon: CloudUpload, role: 'publisher' },
  { to: '/catalogue', label: 'Data catalogue', icon: DataBase },
  { to: '/coverage', label: 'Coverage map', icon: Map },
  { to: '/requests', label: 'Data requests', icon: Task, role: 'publisher', signedInOnly: true },
  { to: '/organisation', label: 'Organisation', icon: Enterprise, role: 'orgAdmin', signedInOnly: true },
  { to: '/notifications', label: 'Notifications', icon: Notification, signedInOnly: true },
];

// Carbon's lg breakpoint: from here up the side menu sits beside the content instead of over it
const WIDE = '(min-width: 66rem)';
const NAV_COLLAPSED_KEY = 'agric-cop.nav-collapsed';

function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

export default function AppShell() {
  // expanded: the overlay menu on small screens; collapsed: the docked menu hidden on wide screens (remembered)
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(NAV_COLLAPSED_KEY) === 'true');
  const wide = useWide();
  const navOpen = wide ? !collapsed : expanded;
  useEffect(() => localStorage.setItem(NAV_COLLAPSED_KEY, String(collapsed)), [collapsed]);
  const [userOpen, setUserOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [demoMode, setDemoMode] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { mode, toggle } = useThemeMode();
  const { user, logout } = useAuth();
  // The header is always dark; the side menu and header panels follow the chosen mode
  const zone = `cds--${CARBON_THEME[mode]}`;
  const { items: notifications, unread } = useNotifications();

  // Sample data tools exist only while the server runs in demo mode
  useEffect(() => {
    fetchConfig().then((c) => setDemoMode(c.demoMode), () => {});
  }, [user]);
  const demoTools = demoMode && hasRole(user, 'admin');

  // Requests needing the data owner's attention (shown next to "Data requests")
  useEffect(() => {
    if (!hasRole(user, 'publisher')) return setPendingRequests(0);
    const load = () => requestRepository.openCount().then(setPendingRequests, () => {});
    load();
    window.addEventListener(REQUESTS_CHANGED, load);
    return () => window.removeEventListener(REQUESTS_CHANGED, load);
  }, [user]);

  const go = (e: React.MouseEvent | null, to: string) => {
    e?.preventDefault();
    setExpanded(false);
    setUserOpen(false);
    setBellOpen(false);
    navigate(to);
  };
  const isActive = (to: string) =>
    to === '/' ? pathname === '/' : pathname.startsWith(to) || (to === '/catalogue' && pathname.startsWith('/datasets'));

  return (
    <Theme theme="g100">
      <Header aria-label="Agric CoP">
        <SkipToContent />
        <HeaderMenuButton
          aria-label={navOpen ? 'Close menu' : 'Open menu'}
          isActive={navOpen}
          isCollapsible
          onClick={() => (wide ? setCollapsed((v) => !v) : setExpanded((v) => !v))}
          aria-expanded={navOpen}
        />
        <HeaderName href="/" prefix="Agric" onClick={(e: React.MouseEvent) => go(e, '/')}>
          CoP
        </HeaderName>
        <HeaderGlobalBar>
          {demoTools && (
            <HeaderGlobalAction
              aria-label="Load 1,000 synthetic records (stress test)"
              tooltipAlignment="end"
              onClick={async () => {
                if (confirm('Add 1,000 synthetic test records to the demo database? Use "Reset demo database" to remove them.')) {
                  await datasetRepository.loadSynthetic(1000).catch((e: Error) => alert(e.message));
                }
              }}
            >
              <Chemistry size={20} />
            </HeaderGlobalAction>
          )}
          {demoTools && (
            <HeaderGlobalAction
              aria-label="Reset demo database"
              tooltipAlignment="end"
              onClick={() => setResetOpen(true)}
            >
              <Reset size={20} />
            </HeaderGlobalAction>
          )}
          <HeaderGlobalAction
            aria-label={mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            tooltipAlignment="end"
            onClick={toggle}
          >
            {mode === 'dark' ? <Light size={20} /> : <Asleep size={20} />}
          </HeaderGlobalAction>
          {user && (
            <HeaderGlobalAction
              aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
              tooltipAlignment="end"
              isActive={bellOpen}
              onClick={() => {
                setUserOpen(false);
                setBellOpen((v) => !v);
              }}
            >
              <span className="bell">
                <Notification size={20} />
                {unread > 0 && <span className="bell__count" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
              </span>
            </HeaderGlobalAction>
          )}
          {user ? (
            <HeaderGlobalAction
              aria-label={`Account: ${user.name}`}
              tooltipAlignment="end"
              isActive={userOpen}
              onClick={() => {
                setBellOpen(false);
                setUserOpen((v) => !v);
              }}
            >
              <UserAvatar size={20} />
            </HeaderGlobalAction>
          ) : (
            <HeaderGlobalAction
              aria-label="Log in"
              tooltipAlignment="end"
              onClick={() => navigate('/login', { state: { from: pathname } })}
            >
              <LoginIcon size={20} />
            </HeaderGlobalAction>
          )}
        </HeaderGlobalBar>

        {user && (
          <HeaderPanel expanded={bellOpen} aria-label="New notifications" className={`bell-panel ${zone}`}>
            <div className="bell-panel__head">
              <strong>Notifications</strong>
              <Button kind="ghost" size="sm" disabled={!unread}
                onClick={() => notificationRepository.setRead(notifications.filter((n) => !n.read).map((n) => n.id), true).catch(() => {})}>
                Mark all as read
              </Button>
            </div>
            <ul className="notif-list">
              {notifications.filter((n) => !n.read).slice(0, 6).map((n) => <NotificationItem key={n.id} item={n} compact onOpen={() => setBellOpen(false)} />)}
            </ul>
            {!unread && <p className="notif-empty">You're up to date.</p>}
            <Button kind="ghost" size="md" onClick={() => go(null, '/notifications')}>View all and preferences</Button>
          </HeaderPanel>
        )}

        {user && (
          <HeaderPanel expanded={userOpen} aria-label="Account menu" className={zone}>
            <div className="user-panel">
              <div className="user-panel__name">{user.name}</div>
              <div className="user-panel__meta">{user.email}</div>
              <div className="user-panel__meta">{user.organisation}</div>
              <div><Tag type="blue" size="sm">{ROLE_INFO[user.role].label}</Tag></div>
              <Button kind="tertiary" size="md" renderIcon={UserProfile} onClick={() => go(null, '/account')}>
                Account &amp; API keys
              </Button>
              <Button
                kind="ghost"
                size="md"
                renderIcon={Logout}
                onClick={() => {
                  // Leave protected pages first so the route guard doesn't bounce to /login
                  setUserOpen(false);
                  navigate('/');
                  setTimeout(logout, 0);
                }}
              >
                Log out
              </Button>
            </div>
          </HeaderPanel>
        )}

        <SideNav className={`app-nav ${collapsed ? 'app-nav--collapsed' : ''} ${zone}`} aria-label="Side navigation" expanded={expanded} isPersistent onOverlayClick={() => setExpanded(false)}>
          <SideNavItems>
            {NAV.filter((n) => (n.signedInOnly ? hasRole(user, n.role ?? 'viewer') : !n.role || !user || hasRole(user, n.role))).map(({ to, label, icon }) => (
              <SideNavLink key={to} href={to} renderIcon={icon} isActive={isActive(to)} onClick={(e: React.MouseEvent) => go(e, to)}>
                {label}
                {to === '/notifications' && unread > 0 && <span className="nav-count" aria-label={`${unread} unread`}>{unread}</span>}
                {to === '/requests' && pendingRequests > 0 && <span className="nav-count" aria-label={`${pendingRequests} need action`}>{pendingRequests}</span>}
              </SideNavLink>
            ))}
            <SideNavDivider />
            {user ? (
              <SideNavLink href="/account" renderIcon={UserProfile} isActive={pathname === '/account'} onClick={(e: React.MouseEvent) => go(e, '/account')}>
                Account &amp; API keys
              </SideNavLink>
            ) : (
              <SideNavLink href="/login" renderIcon={LoginIcon} onClick={(e: React.MouseEvent) => { e.preventDefault(); navigate('/login', { state: { from: pathname } }); }}>
                Log in
              </SideNavLink>
            )}
            <SideNavLink href="https://www.iso.org/standard/26020.html" target="_blank" rel="noreferrer">
              ISO 19115 reference
            </SideNavLink>
          </SideNavItems>
        </SideNav>
      </Header>
      {demoTools && (
        <Theme theme={mode === 'dark' ? 'g100' : 'white'}>
          <DangerConfirmModal
            open={resetOpen}
            label="Administration"
            heading="Reset the demo database?"
            consequences={[
              <>Every dataset record is replaced with the 12 original sample records.</>,
              <>All uploads and their files, review decisions and the synthetic stress-test records are deleted.</>,
              <>User accounts and API keys are not affected.</>,
            ]}
            confirmLabel="Yes, reset database"
            cancelLabel="No, keep current data"
            countdown={5}
            onCancel={() => setResetOpen(false)}
            onConfirm={async () => {
              await datasetRepository.reset();
              setResetOpen(false);
            }}
          />
        </Theme>
      )}
    </Theme>
  );
}
