import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button, CodeSnippet, FileUploaderButton, InlineNotification, Modal, Select, SelectItem, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TableHeader, TableRow, TabList, TabPanel, TabPanels, Tabs, Tag, TextArea, TextInput,
} from '@carbon/react';
import { Add, Checkmark, Close } from '@carbon/icons-react';
import { useAuth } from '../auth';
import { datasetRepository } from '../db/repository';
import { useDatasets } from '../db/useDatasets';
import { organisationRepository, useOrganisations } from '../db/organisations';
import Announcements from '../components/Announcements';
import DangerConfirmModal from '../components/DangerConfirmModal';
import { DataTypeTag } from '../components/StatusTag';
import { formatDate } from '../lib/format';
import { dataTypeOf } from '../lib/services';
import { hasRole, manages, ROLE_INFO, ROLES, type Role, type User } from '../types/auth';
import { MEMBER_ROLES, type Invitation, type MemberRole, type Organisation as Org } from '../types/organisations';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/** Organisational admins run their own organisation here; superadmins can open any of them. */
export default function Organisation() {
  const { user } = useAuth();
  const all = useOrganisations();
  const [chosen, setChosen] = useState<string>();
  const [adding, setAdding] = useState<string>(); // name being typed; undefined = closed
  const [addError, setAddError] = useState<string>();
  if (!user) return null;

  const superadmin = hasRole(user, 'admin');
  const mine = all.filter((o) => manages(user, o.name));
  const org = mine.find((o) => o.id === chosen) ?? mine.find((o) => o.name === user.organisation) ?? mine[0];

  async function add() {
    if (!adding?.trim()) return;
    try {
      const o = await organisationRepository.add(adding.trim());
      setChosen(o.id);
      setAdding(undefined);
    } catch (e) {
      setAddError(message(e));
    }
  }

  return (
    <>
      <div className="page-header">
        <div className="page-header__row">
          <div>
            <h1>{superadmin ? 'Organisations' : 'Your organisation'}</h1>
            <p>
              {superadmin
                ? 'Members, approvals, branding and announcements for every organisation, and all user accounts.'
                : `Members, approvals, branding and announcements for ${user.organisation}.`}
            </p>
          </div>
          {superadmin && (
            <div className="org-picker">
              <Select id="org-pick" labelText="Organisation" value={org?.id ?? ''} onChange={(e) => setChosen(e.target.value)}>
                {mine.map((o) => <SelectItem key={o.id} value={o.id} text={o.name} />)}
              </Select>
              <Button kind="tertiary" size="md" renderIcon={Add} onClick={() => { setAdding(''); setAddError(undefined); }}>Add organisation</Button>
            </div>
          )}
        </div>
      </div>

      {org ? (
        <Tabs>
          <TabList aria-label="Organisation sections">
            <Tab>Members</Tab>
            <Tab>Data approvals</Tab>
            <Tab>Branding</Tab>
            <Tab>Announcements</Tab>
            {superadmin ? <Tab>All users</Tab> : null}
          </TabList>
          <TabPanels>
            <TabPanel><Members key={org.id} org={org} me={user} /></TabPanel>
            <TabPanel><Approvals org={org} /></TabPanel>
            <TabPanel><Branding key={org.id} org={org} /></TabPanel>
            <TabPanel><Announcements key={org.id} organisationId={org.id} /></TabPanel>
            {superadmin ? <TabPanel><AllUsers me={user} /></TabPanel> : null}
          </TabPanels>
        </Tabs>
      ) : (
        <p className="notif-empty">Your membership of an organisation has not been confirmed yet.</p>
      )}

      <Modal open={adding !== undefined} modalHeading="Add organisation" primaryButtonText="Add" secondaryButtonText="Cancel"
        primaryButtonDisabled={!adding?.trim()} onRequestClose={() => setAdding(undefined)} onRequestSubmit={add}>
        <TextInput id="org-name" labelText="Name" maxLength={300} value={adding ?? ''} data-modal-primary-focus
          helperText="Everyone is told about the new organisation automatically. Invite its first administrator next."
          invalid={!!addError} invalidText={addError} onChange={(e) => { setAdding(e.target.value); setAddError(undefined); }} />
      </Modal>
    </>
  );
}

function Head({ columns }: { columns: string[] }) {
  return (
    <TableHead>
      <TableRow>{columns.map((h, i) => <TableHeader key={i}>{h}</TableHeader>)}</TableRow>
    </TableHead>
  );
}

function Members({ org, me }: { org: Org; me: User }) {
  const [members, setMembers] = useState<User[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState<User | null>(null);
  const [inviting, setInviting] = useState<{ email: string; role: MemberRole; error?: string; link?: string } | null>(null);

  const load = useCallback(() => {
    organisationRepository.members(org.id).then(setMembers, (e) => setError(message(e)));
    organisationRepository.invitations(org.id).then(setInvitations, () => {});
  }, [org.id]);
  useEffect(load, [load]);

  const run = (job: Promise<unknown>) => {
    setError(undefined);
    return job.catch((e) => setError(message(e))).then(load);
  };

  async function sendInvite() {
    if (!inviting) return;
    if (!EMAIL.test(inviting.email.trim())) return setInviting({ ...inviting, error: 'Enter a valid email address.' });
    try {
      const link = await organisationRepository.invite(org.id, inviting.email.trim(), inviting.role);
      setInviting({ ...inviting, error: undefined, link });
      load();
    } catch (e) {
      setInviting({ ...inviting, error: message(e) });
    }
  }

  const waiting = members.filter((u) => !u.organisationVerified).length;
  const open = invitations.filter((i) => i.state === 'open');
  return (
    <>
      {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
      <TableContainer title="Members" description={waiting ? `${waiting} waiting for confirmation. They have no access to your data until you confirm them.` : members.length === 1 ? '1 person' : `${members.length} people`}>
        <div className="notif-toolbar">
          <Button size="md" renderIcon={Add} onClick={() => setInviting({ email: '', role: 'viewer' })}>Invite member</Button>
        </div>
        <Table aria-label="Members">
          <Head columns={['Name', 'Email', 'Role', 'Last login', '']} />
          <TableBody>
            {members.map((u) => {
              const fixed = u.id === me.id || u.role === 'admin';
              return (
                <TableRow key={u.id}>
                  <TableCell>{u.name}{u.id === me.id ? ' (you)' : ''}</TableCell>
                  <TableCell>{u.email}</TableCell>
                  <TableCell>
                    {fixed || !u.organisationVerified ? ROLE_INFO[u.role].label : (
                      <Select id={`role-${u.id}`} labelText={`Role of ${u.name}`} hideLabel size="sm" value={u.role}
                        onChange={(e) => run(organisationRepository.updateMember(org.id, u.id, e.target.value as MemberRole))}>
                        {MEMBER_ROLES.map((r) => <SelectItem key={r} value={r} text={ROLE_INFO[r].label} />)}
                      </Select>
                    )}
                  </TableCell>
                  <TableCell>{u.lastLoginAt ? formatDate(u.lastLoginAt) : 'Never'}</TableCell>
                  <TableCell>
                    {!fixed && (
                      <span className="tag-row">
                        {!u.organisationVerified && (
                          <Button kind="primary" size="sm" onClick={() => run(organisationRepository.updateMember(org.id, u.id))}>Confirm</Button>
                        )}
                        <Button kind="danger--ghost" size="sm" onClick={() => setRemoving(u)}>{u.organisationVerified ? 'Remove' : 'Decline'}</Button>
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
            {!members.length && <TableRow><TableCell colSpan={5} className="table-empty">No members yet. Invite the first one.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>

      <TableContainer title="Open invitations" style={{ marginTop: 32 }}>
          <Table aria-label="Open invitations">
            <Head columns={['Email', 'Role', 'Invited by', 'Valid until', '']} />
            <TableBody>
              {open.map((i) => (
                <TableRow key={i.id}>
                  <TableCell>{i.email}</TableCell>
                  <TableCell>{ROLE_INFO[i.role].label}</TableCell>
                  <TableCell>{i.invitedBy}</TableCell>
                  <TableCell>{formatDate(i.expiresAt)}</TableCell>
                  <TableCell>
                    <Button kind="danger--ghost" size="sm" onClick={() => run(organisationRepository.cancelInvitation(org.id, i.id))}>Cancel invitation</Button>
                  </TableCell>
                </TableRow>
              ))}
              {!open.length && (
                <TableRow><TableCell colSpan={5} className="table-empty">No open invitations. Use “Invite member” to add someone.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>

      <Modal
        open={!!inviting}
        modalHeading={inviting?.link ? 'Invitation ready' : `Invite someone to ${org.name}`}
        passiveModal={!!inviting?.link}
        primaryButtonText="Create invitation"
        secondaryButtonText="Cancel"
        onRequestClose={() => setInviting(null)}
        onRequestSubmit={sendInvite}
      >
        {inviting?.link ? (
          <div className="secret-box">
            <InlineNotification kind="warning" lowContrast hideCloseButton title="Copy this link now."
              subtitle={`It won't be shown again. Agric CoP doesn't send email yet, so send it to ${inviting.email} yourself. It works once, for 14 days.`} />
            <CodeSnippet type="multi" feedback="Copied" wrapText aria-label="Invitation link">{inviting.link}</CodeSnippet>
          </div>
        ) : inviting && (
          <div className="secret-box">
            <TextInput id="inv-email" type="email" labelText="Email" value={inviting.email} data-modal-primary-focus
              onChange={(e) => setInviting({ ...inviting, email: e.target.value, error: undefined })}
              invalid={!!inviting.error} invalidText={inviting.error} />
            <Select id="inv-role" labelText="Role" value={inviting.role} helperText={ROLE_INFO[inviting.role].description}
              onChange={(e) => setInviting({ ...inviting, role: e.target.value as MemberRole })}>
              {MEMBER_ROLES.map((r) => <SelectItem key={r} value={r} text={ROLE_INFO[r].label} />)}
            </Select>
          </div>
        )}
      </Modal>

      <DangerConfirmModal
        open={!!removing}
        label={removing?.organisationVerified ? 'Remove member' : 'Decline request'}
        heading={removing?.organisationVerified ? `Remove ${removing.name}?` : `Decline ${removing?.name ?? ''}?`}
        consequences={[
          <>They lose access to {org.name}'s drafts, data requests and announcements.</>,
          <>Their account stays, as a data user without an organisation. Datasets they uploaded stay with {org.name}.</>,
        ]}
        confirmLabel={removing?.organisationVerified ? 'Yes, remove' : 'Yes, decline'}
        cancelLabel="No, go back"
        countdown={3}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          await organisationRepository.removeMember(org.id, removing!.id);
          setRemoving(null);
          load();
        }}
      />
    </>
  );
}

function Approvals({ org }: { org: Org }) {
  const navigate = useNavigate();
  const { data } = useDatasets({ publication: 'pendingReview' });
  const [error, setError] = useState<string>();
  const rows = data.filter((d) => d.metadata.pointOfContact.organisationName === org.name);
  const decide = (id: string, status: 'published' | 'rejected') => {
    setError(undefined);
    datasetRepository.updateStatus(id, status).catch((e) => setError(message(e)));
  };
  return (
    <>
      {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
      <TableContainer title="Waiting for approval" description="Approved datasets become public straight away. Open a dataset to check its metadata first.">
        <Table aria-label="Datasets waiting for approval">
          <Head columns={['Title', 'Structure', 'Licence', 'Uploaded', '']} />
          <TableBody>
            {rows.map((d) => (
              <TableRow key={d.id}>
                <TableCell>
                  <Button kind="ghost" size="sm" onClick={() => navigate(`/datasets/${d.id}`)}>{d.metadata.title}</Button>
                </TableCell>
                <TableCell><DataTypeTag type={dataTypeOf(d)} /></TableCell>
                <TableCell>{d.metadata.otherConstraints}</TableCell>
                <TableCell>{formatDate(d.uploadedAt)} by {d.uploadedBy}</TableCell>
                <TableCell>
                  <span className="tag-row">
                    <Button size="sm" renderIcon={Checkmark} onClick={() => decide(d.id, 'published')}>Approve</Button>
                    <Button kind="danger--ghost" size="sm" renderIcon={Close} onClick={() => decide(d.id, 'rejected')}>Reject</Button>
                  </span>
                </TableCell>
              </TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={5} className="table-empty">Nothing is waiting for approval.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}

function Branding({ org }: { org: Org }) {
  const [f, setF] = useState({ description: org.description ?? '', website: org.website ?? '', accent: org.accent ?? '#198038' });
  const [note, setNote] = useState<{ kind: 'success' | 'error'; text: string }>();
  const website = f.website.trim();
  const badWebsite = !!website && !/^https?:\/\/\S+$/.test(website);
  const run = (job: Promise<unknown>, done: string) =>
    job.then(() => setNote({ kind: 'success', text: done }), (e) => setNote({ kind: 'error', text: message(e) }));

  return (
    <div className="form-panel">
      <div>
        <h2 className="section-title">Branding</h2>
        <p className="section-desc">Shown on the page of every dataset {org.name} publishes.</p>
      </div>
      {note && <InlineNotification kind={note.kind} lowContrast title={note.text} onClose={() => setNote(undefined)} />}
      <div className="org-logo-row">
        {org.logo ? <img className="org-logo" src={org.logo} alt={`${org.name} logo`} /> : <span className="iso-ref">No logo yet</span>}
        <FileUploaderButton labelText={org.logo ? 'Change logo' : 'Add logo'} accept={['.png', '.jpg', '.jpeg']} buttonKind="tertiary" size="md"
          disableLabelChanges
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) run(organisationRepository.setLogo(org.id, file), 'Logo saved.');
            e.target.value = '';
          }} />
        {org.logo && <Button kind="danger--ghost" size="md" onClick={() => run(organisationRepository.removeLogo(org.id), 'Logo removed.')}>Remove logo</Button>}
      </div>
      <p className="iso-ref">PNG or JPEG, up to 512 KB.</p>
      <TextArea id="br-desc" labelText="About the organisation" rows={3} enableCounter maxCount={1000} value={f.description}
        onChange={(e) => setF({ ...f, description: e.target.value })} />
      <div className="form-grid">
        <TextInput id="br-web" type="url" labelText="Website" placeholder="https://" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })}
          invalid={badWebsite} invalidText="Start with https:// or http://" />
        <div>
          <label className="cds--label" htmlFor="br-accent">Accent colour</label>
          <input id="br-accent" type="color" className="org-accent" value={f.accent} onChange={(e) => setF({ ...f, accent: e.target.value })} />
        </div>
      </div>
      <div>
        <Button disabled={badWebsite} onClick={() => run(
          organisationRepository.setBranding(org.id, { description: f.description.trim(), website, accent: f.accent }), 'Branding saved.')}>
          Save branding
        </Button>
      </div>
    </div>
  );
}

function AllUsers({ me }: { me: User }) {
  const [users, setUsers] = useState<User[] | null>(null);
  const [error, setError] = useState<string>();
  const [promoting, setPromoting] = useState<User | null>(null);
  const load = useCallback(() => organisationRepository.allUsers().then(setUsers, (e) => setError(message(e))), []);
  useEffect(() => {
    load();
  }, [load]);
  const update = (u: User, patch: { role?: Role; organisationVerified?: boolean }) => {
    setError(undefined);
    organisationRepository.updateUser(u.id, patch).catch((e) => setError(message(e))).then(load);
  };
  return (
    <>
      {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
      <TableContainer title="All users" description={users ? `${users.length} accounts across all organisations` : 'Loading…'}>
        <Table aria-label="All users">
          <Head columns={['Name', 'Email', 'Organisation', 'Role']} />
          <TableBody>
            {!users?.length && (
              <TableRow><TableCell colSpan={4} className="table-empty">{users ? 'No accounts yet.' : 'Loading…'}</TableCell></TableRow>
            )}
            {users?.map((u) => (
              <TableRow key={u.id}>
                <TableCell>{u.name}{u.id === me.id ? ' (you)' : ''}</TableCell>
                <TableCell>{u.email}</TableCell>
                <TableCell>
                  <span className="tag-row">
                    {u.organisation || 'None'}
                    {!!u.organisation && !u.organisationVerified && (
                      <>
                        <Tag type="warm-gray" size="sm">Not confirmed</Tag>
                        <Button kind="ghost" size="sm" onClick={() => update(u, { organisationVerified: true })}>Confirm</Button>
                      </>
                    )}
                  </span>
                </TableCell>
                <TableCell>
                  {u.id === me.id ? ROLE_INFO[u.role].label : (
                    <Select id={`urole-${u.id}`} labelText={`Role of ${u.name}`} hideLabel size="sm" value={u.role}
                      onChange={(e) => (e.target.value === 'admin' ? setPromoting(u) : update(u, { role: e.target.value as Role }))}>
                      {ROLES.map((r) => <SelectItem key={r} value={r} text={ROLE_INFO[r].label} />)}
                    </Select>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <DangerConfirmModal
        open={!!promoting}
        label="Superadmin access"
        heading={`Make ${promoting?.name ?? ''} a superadmin?`}
        consequences={[
          <>They can see, approve and delete the data of every organisation.</>,
          <>They can change anyone's role, including yours.</>,
        ]}
        confirmLabel="Yes, give full access"
        cancelLabel="No, keep their role"
        countdown={3}
        onCancel={() => setPromoting(null)}
        onConfirm={() => {
          update(promoting!, { role: 'admin' });
          setPromoting(null);
        }}
      />
    </>
  );
}
