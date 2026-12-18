import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import MyRequests from '../components/MyRequests';
import {
  Button, Checkbox, CodeSnippet, DataTable, InlineNotification, Modal, PasswordInput, Select, SelectItem, Tab, TabList,
  TabPanel, TabPanels, Tabs, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow,
  TableToolbar, TableToolbarContent, Tag, TextInput,
} from '@carbon/react';
import { Add, TrashCan } from '@carbon/icons-react';
import { useAuth } from '../auth';
import { AuthError, PASSWORD_RULES, authRepository, passwordOk } from '../db/auth';
import { API_SCOPES, MAX_API_KEYS, ROLE_INFO, hasRole, keyStatus, type ApiKey, type ApiScope } from '../types/auth';
import { formatDate } from '../lib/format';
import { OGC_API, OGC_BASE, WORKSPACE } from '../lib/services';

const TABS = ['profile', 'security', 'api-keys', 'requests'];

export default function Account() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabIndex = Math.max(0, TABS.indexOf(params.get('tab') ?? 'profile'));
  if (!user) return null;
  return (
    <>
      <div className="page-header">
        <h1>
          Account <Tag type="blue" size="md">{ROLE_INFO[user.role].label}</Tag>
        </h1>
        <p>{user.email} · member since {formatDate(user.createdAt)}</p>
      </div>
      <Tabs selectedIndex={tabIndex} onChange={({ selectedIndex }) => setParams({ tab: TABS[selectedIndex] }, { replace: true })}>
        <TabList aria-label="Account sections">
          <Tab>Profile</Tab>
          <Tab>Security</Tab>
          <Tab>API keys</Tab>
          <Tab>Data requests</Tab>
        </TabList>
        <TabPanels>
          <TabPanel><Profile /></TabPanel>
          <TabPanel><Security /></TabPanel>
          <TabPanel><ApiKeys /></TabPanel>
          <TabPanel><MyRequests /></TabPanel>
        </TabPanels>
      </Tabs>
    </>
  );
}

function Profile() {
  const { user, setUser } = useAuth();
  const [form, setForm] = useState({
    name: user!.name, organisation: user!.organisation, position: user!.position ?? '', phone: user!.phone ?? '',
  });
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setSaved(false);
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };
  const invalid = !form.name.trim() || !form.organisation.trim();

  return (
    <div className="form-panel">
      <div>
        <h2 className="section-title">Profile</h2>
        <p className="section-desc">
          Used to pre-fill the point of contact (CI_ResponsibleParty) when you upload datasets.
        </p>
      </div>
      {saved && <InlineNotification kind="success" lowContrast title="Profile saved." onClose={() => setSaved(false)} />}
      {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
      <div className="form-grid">
        <TextInput id="p-name" labelText="Full name" value={form.name} onChange={set('name')}
          invalid={!form.name.trim()} invalidText="Name is required." />
        <TextInput id="p-email" labelText="Email" value={user!.email} readOnly helperText="Contact an administrator to change your email." />
        <TextInput id="p-org" labelText="Organisation" value={form.organisation} onChange={set('organisation')}
          invalid={!form.organisation.trim()} invalidText="Organisation is required."
          helperText={user!.organisationVerified
            ? `Confirmed. Changing it needs a new confirmation${user!.role === 'orgAdmin' ? ' and ends your administrator role' : ''}, and your uploads stay with the current one.`
            : "Not confirmed yet. One of its administrators must confirm you before you can manage your organisation's datasets and requests."} />
        <TextInput id="p-pos" labelText="Position" value={form.position} onChange={set('position')} />
        <TextInput id="p-phone" labelText="Phone" type="tel" value={form.phone} onChange={set('phone')} />
        <TextInput id="p-role" labelText="Role" value={ROLE_INFO[user!.role].label} readOnly helperText={ROLE_INFO[user!.role].description} />
      </div>
      <div>
        <Button
          disabled={invalid || busy}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            try {
              setUser(await authRepository.updateProfile({
                name: form.name.trim(), organisation: form.organisation.trim(),
                position: form.position.trim() || undefined, phone: form.phone.trim() || undefined,
              }));
              setSaved(true);
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not save the profile.');
            } finally {
              setBusy(false);
            }
          }}
        >
          Save profile
        </Button>
      </div>
    </div>
  );
}

function Security() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string }>();
  const [busy, setBusy] = useState(false);
  const nextInvalid = !!next && !passwordOk(next);
  const confirmInvalid = !!confirm && confirm !== next;

  return (
    <div className="form-panel">
      <div>
        <h2 className="section-title">Change password</h2>
        <p className="section-desc">{PASSWORD_RULES}</p>
      </div>
      {msg && <InlineNotification kind={msg.kind} lowContrast title={msg.text} onClose={() => setMsg(undefined)} />}
      <div className="form-grid">
        <PasswordInput id="s-cur" labelText="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        <PasswordInput id="s-new" labelText="New password" value={next} onChange={(e) => setNext(e.target.value)}
          invalid={nextInvalid} invalidText={PASSWORD_RULES} autoComplete="new-password" />
        <PasswordInput id="s-conf" labelText="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
          invalid={confirmInvalid} invalidText="Passwords do not match." autoComplete="new-password" />
      </div>
      <div>
        <Button
          disabled={!current || !next || nextInvalid || confirm !== next || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await authRepository.changePassword(current, next);
              setMsg({ kind: 'success', text: 'Password changed.' });
              setCurrent(''); setNext(''); setConfirm('');
            } catch (e) {
              setMsg({ kind: 'error', text: e instanceof AuthError ? e.message : 'Could not change password.' });
            } finally {
              setBusy(false);
            }
          }}
        >
          Update password
        </Button>
      </div>
    </div>
  );
}

const EXPIRY = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '1 year' },
  { days: 0, label: 'No expiry' },
];

function ApiKeys() {
  const { user } = useAuth();
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiScope[]>(['catalogue:read', 'services:read']);
  const [expiry, setExpiry] = useState(90);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [error, setError] = useState<string>();
  const [revoking, setRevoking] = useState<ApiKey | null>(null);

  const load = useCallback(() => authRepository.listKeys().then(setKeys, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  const allowedScopes = API_SCOPES.filter((s) => !('minRole' in s) || hasRole(user, s.minRole));
  const active = keys.filter((k) => keyStatus(k) === 'active').length;
  const nameInvalid = createOpen && !name.trim();

  async function create() {
    if (!name.trim() || !scopes.length) return;
    setBusy(true);
    setError(undefined);
    try {
      const { key, secret } = await authRepository.createKey(name.trim(), scopes, expiry || undefined);
      setSecret({ name: key.name, value: secret });
      setName('');
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the key.');
    } finally {
      setBusy(false);
      setCreateOpen(false);
    }
  }

  const headers = [
    { key: 'name', header: 'Name' },
    { key: 'prefix', header: 'Key' },
    { key: 'scopes', header: 'Scopes' },
    { key: 'created', header: 'Created' },
    { key: 'expires', header: 'Expires' },
    { key: 'status', header: 'Status' },
    { key: 'actions', header: '' },
  ];
  const byId = new Map(keys.map((k) => [k.id, k]));

  return (
    <>
      <InlineNotification
        kind="info"
        lowContrast
        hideCloseButton
        title="API keys authenticate scripts, GIS clients and applications."
        subtitle="Send the key in the X-API-Key header. Only a hash of each key is stored, so it is shown once: keep it in a password manager or secrets vault."
      />
      {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
      <DataTable rows={keys.map((k) => ({ id: k.id, name: k.name }))} headers={headers}>
        {({ rows, headers, getTableProps, getHeaderProps, getRowProps, getTableContainerProps }) => (
          <TableContainer title="Your API keys" description={`${active} of ${MAX_API_KEYS} active keys used${active >= MAX_API_KEYS ? '. Revoke one to create another.' : ''}`} {...getTableContainerProps()}>
            <TableToolbar aria-label="API key toolbar">
              <TableToolbarContent>
                <Button renderIcon={Add} disabled={active >= MAX_API_KEYS} onClick={() => setCreateOpen(true)}>Create API key</Button>
              </TableToolbarContent>
            </TableToolbar>
            <Table {...getTableProps()}>
              <TableHead>
                <TableRow>
                  {headers.map((h) => <TableHeader {...getHeaderProps({ header: h })} key={h.key}>{h.header}</TableHeader>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => {
                  const k = byId.get(row.id);
                  if (!k) return null; // DataTable can hold a removed row for one render
                  const st = keyStatus(k);
                  return (
                    <TableRow {...getRowProps({ row })} key={row.id}>
                      <TableCell>{k.name}</TableCell>
                      <TableCell className="mono">{k.prefix}…</TableCell>
                      <TableCell>
                        <span className="tag-row">{k.scopes.map((s) => <Tag key={s} type="gray" size="sm">{s}</Tag>)}</span>
                      </TableCell>
                      <TableCell>{formatDate(k.createdAt)}</TableCell>
                      <TableCell>{k.expiresAt ? formatDate(k.expiresAt) : 'Never'}</TableCell>
                      <TableCell>
                        <Tag size="sm" type={st === 'active' ? 'green' : st === 'expired' ? 'warm-gray' : 'red'}>
                          {st[0].toUpperCase() + st.slice(1)}
                        </Tag>
                      </TableCell>
                      <TableCell>
                        {st === 'active' && (
                          <Button kind="danger--ghost" size="sm" renderIcon={TrashCan} onClick={() => setRevoking(k)}>
                            Revoke
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!rows.length && (
                  <TableRow>
                    <TableCell colSpan={headers.length} className="table-empty">You have no API keys yet.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DataTable>

      <Modal
        open={createOpen}
        modalHeading="Create API key"
        primaryButtonText={busy ? 'Creating…' : 'Create key'}
        secondaryButtonText="Cancel"
        primaryButtonDisabled={busy || !name.trim() || !scopes.length}
        onRequestClose={() => setCreateOpen(false)}
        onRequestSubmit={create}
      >
        <div className="secret-box">
          <TextInput id="k-name" labelText="Key name" placeholder="e.g. QGIS workstation, nightly ETL"
            value={name} onChange={(e) => setName(e.target.value)} invalid={nameInvalid && name !== ''} data-modal-primary-focus />
          <fieldset className="cds--fieldset">
            <legend className="cds--label">Scopes</legend>
            {allowedScopes.map((s) => (
              <Checkbox key={s.id} id={`scope-${s.id}`} labelText={`${s.label} — ${s.description}`}
                checked={scopes.includes(s.id)}
                onChange={(_, { checked }) => setScopes((cur) => (checked ? [...cur, s.id] : cur.filter((x) => x !== s.id)))} />
            ))}
            {!scopes.length && <div className="cds--form-requirement" style={{ display: 'block' }}>Select at least one scope.</div>}
          </fieldset>
          <Select id="k-exp" labelText="Expiry" value={String(expiry)} onChange={(e) => setExpiry(Number(e.target.value))}>
            {EXPIRY.map((x) => <SelectItem key={x.days} value={String(x.days)} text={x.label} />)}
          </Select>
        </div>
      </Modal>

      <Modal
        open={!!secret}
        modalHeading={`API key created: ${secret?.name ?? ''}`}
        passiveModal
        onRequestClose={() => setSecret(null)}
      >
        {secret && (
          <div className="secret-box">
            <InlineNotification kind="warning" lowContrast hideCloseButton
              title="Copy this key now."
              subtitle="It won't be shown again. If you lose it, revoke it and create a new one." />
            <CodeSnippet type="single" feedback="Copied" aria-label="New API key">{secret.value}</CodeSnippet>
            <div>
              <p className="section-desc">Example: list WFS layers</p>
              <CodeSnippet type="multi" feedback="Copied" wrapText>
                {`curl -H "X-API-Key: ${secret.value}" \\\n  "${OGC_BASE}/${WORKSPACE}/wfs?service=WFS&version=2.0.0&request=GetCapabilities"`}
              </CodeSnippet>
            </div>
            <div>
              <p className="section-desc">Example: OGC API – Features collections</p>
              <CodeSnippet type="multi" feedback="Copied" wrapText>
                {`curl -H "X-API-Key: ${secret.value}" "${OGC_API}/collections?f=json"`}
              </CodeSnippet>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!revoking}
        danger
        modalHeading={`Revoke "${revoking?.name ?? ''}"?`}
        primaryButtonText="Revoke key"
        secondaryButtonText="Cancel"
        onRequestClose={() => setRevoking(null)}
        onRequestSubmit={async () => {
          await authRepository.revokeKey(revoking!.id).catch((e: Error) => setError(e.message));
          setRevoking(null);
          load();
        }}
      >
        <p>Applications using this key will stop working immediately. This can't be undone.</p>
      </Modal>
    </>
  );
}
