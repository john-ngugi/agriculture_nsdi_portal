import { useEffect, useState } from 'react';
import {
  Button, Checkbox, ComposedModal, InlineNotification, ModalBody, ModalFooter, ModalHeader, RadioButton,
  RadioButtonGroup, Select, SelectItem, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow,
  Tag, TextArea, TextInput,
} from '@carbon/react';
import { Add } from '@carbon/icons-react';
import { NOTIFICATIONS_CHANGED, notificationRepository } from '../db/notifications';
import { ANNOUNCEMENT_TYPES, announcementState, type Announcement, type AnnouncementState } from '../types/notifications';
import DangerConfirmModal from './DangerConfirmModal';

const STATE: Record<AnnouncementState, { label: string; tag: 'gray' | 'blue' | 'green' | 'red' }> = {
  draft: { label: 'Draft', tag: 'gray' },
  scheduled: { label: 'Scheduled', tag: 'blue' },
  live: { label: 'Sent', tag: 'green' },
  withdrawn: { label: 'Withdrawn', tag: 'red' },
};
const LINKS = [
  { to: '', label: 'No link' },
  { to: '/', label: 'Dashboard' },
  { to: '/catalogue', label: 'Data catalogue' },
  { to: '/coverage', label: 'Coverage map' },
  { to: '/upload', label: 'Upload dataset' },
];
const BLANK = {
  type: 'News' as Announcement['type'], title: '', body: '', link: '',
  important: false, timing: 'now' as 'now' | 'later', sendAt: '',
};
const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

/** Organisational admins write, schedule and withdraw messages to their organisation's members. */
export default function Announcements({ organisationId }: { organisationId: string }) {
  const [rows, setRows] = useState<Announcement[]>([]);
  const [editing, setEditing] = useState<{ id?: string } | null>(null);
  const [f, setF] = useState(BLANK);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [flash, setFlash] = useState<string>();
  const [withdrawing, setWithdrawing] = useState<Announcement | null>(null);

  useEffect(() => {
    const load = () => notificationRepository.announcements(organisationId).then(setRows, () => {});
    load();
    window.addEventListener(NOTIFICATIONS_CHANGED, load);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, load);
  }, [organisationId]);

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setErrors((e) => ({ ...e, [k]: '' }));
  };
  const open = (a?: Announcement) => {
    setF(a ? { ...BLANK, type: a.type, title: a.title, body: a.body, link: a.link ?? '', important: a.important } : BLANK);
    setErrors({});
    setEditing({ id: a?.id });
  };

  async function submit(send: boolean) {
    const e: Record<string, string> = {};
    if (!f.title.trim()) e.title = 'Enter a title.';
    if (send && !f.body.trim()) e.body = 'Write the message.';
    if (send && f.timing === 'later' && !(f.sendAt && new Date(f.sendAt) > new Date())) e.sendAt = 'Choose a future date and time.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const publishAt = !send ? undefined : f.timing === 'later' ? new Date(f.sendAt).toISOString() : new Date().toISOString();
    try {
      await notificationRepository.saveAnnouncement(
        organisationId,
        { type: f.type, title: f.title.trim(), body: f.body.trim(), link: f.link || undefined, important: f.important },
        { id: editing?.id, publishAt },
      );
      setFlash(!send ? 'Draft saved.' : f.timing === 'later' ? `Scheduled for ${when(publishAt)}.` : 'Announcement sent.');
      setEditing(null);
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : 'Could not save the announcement.' });
    }
  }

  return (
    <>
      {flash && <InlineNotification kind="success" lowContrast title={flash} onClose={() => setFlash(undefined)} />}
      <TableContainer
        title="Announcements"
        description="Messages to the members of this organisation only. New datasets, requests and organisations are announced automatically."
      >
        <div className="notif-toolbar">
          <Button size="md" renderIcon={Add} onClick={() => open()}>New announcement</Button>
        </div>
        <Table aria-label="Announcements">
          <TableHead>
            <TableRow>
              {['Title', 'Type', 'Send time', 'Status', ''].map((h, i) => <TableHeader key={i}>{h}</TableHeader>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((a) => {
              const state = announcementState(a);
              return (
                <TableRow key={a.id}>
                  <TableCell>{a.title}</TableCell>
                  <TableCell>{a.type}</TableCell>
                  <TableCell>{when(a.publishAt)}</TableCell>
                  <TableCell>
                    <span className="tag-row">
                      <Tag type={STATE[state].tag} size="sm">{STATE[state].label}</Tag>
                      {a.important && <Tag type="red" size="sm">Important</Tag>}
                    </span>
                  </TableCell>
                  <TableCell>
                    {state === 'draft' && <Button kind="ghost" size="sm" onClick={() => open(a)}>Edit</Button>}
                    {(state === 'live' || state === 'scheduled') && (
                      <Button kind="danger--ghost" size="sm" onClick={() => setWithdrawing(a)}>Withdraw</Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
            {!rows.length && <TableRow><TableCell colSpan={5} className="table-empty">No announcements yet.</TableCell></TableRow>}
          </TableBody>
        </Table>
      </TableContainer>

      <ComposedModal open={!!editing} onClose={() => setEditing(null)} preventCloseOnClickOutside>
        <ModalHeader label="Announcements" title={editing?.id ? 'Edit draft' : 'New announcement'} closeModal={() => setEditing(null)} />
        <ModalBody hasForm>
          <div className="req-form">
            {errors.form && <InlineNotification kind="error" lowContrast hideCloseButton title={errors.form} />}
            <div className="form-grid">
              <Select id="an-type" labelText="Type" value={f.type} onChange={(e) => set('type', e.target.value as Announcement['type'])}>
                {ANNOUNCEMENT_TYPES.map((t) => <SelectItem key={t} value={t} text={t} />)}
              </Select>
            </div>
            <TextInput id="an-title" labelText="Title" maxLength={120} value={f.title} onChange={(e) => set('title', e.target.value)}
              invalid={!!errors.title} invalidText={errors.title} />
            <TextArea id="an-body" labelText="Message" rows={4} enableCounter maxCount={1000} value={f.body}
              onChange={(e) => set('body', e.target.value)} invalid={!!errors.body} invalidText={errors.body} />
            <Select id="an-link" labelText="Page to open (optional)" value={f.link} onChange={(e) => set('link', e.target.value)}>
              {LINKS.map((l) => <SelectItem key={l.to} value={l.to} text={l.label} />)}
            </Select>
            <Checkbox id="an-important" labelText="Important: also send to people who have turned announcements off"
              checked={f.important} onChange={(_, { checked }) => set('important', checked)} />
            <RadioButtonGroup legendText="When to send" name="an-timing" valueSelected={f.timing} onChange={(v) => set('timing', v as 'now' | 'later')}>
              <RadioButton id="an-now" value="now" labelText="Now" />
              <RadioButton id="an-later" value="later" labelText="Later" />
            </RadioButtonGroup>
            {f.timing === 'later' && (
              <TextInput id="an-sendat" type="datetime-local" labelText="Send at (your local time)" value={f.sendAt}
                onChange={(e) => set('sendAt', e.target.value)} invalid={!!errors.sendAt} invalidText={errors.sendAt} />
            )}
          </div>
        </ModalBody>
        <ModalFooter>
          <Button kind="secondary" onClick={() => submit(false)}>Save as draft</Button>
          <Button kind="primary" onClick={() => submit(true)}>{f.timing === 'later' ? 'Schedule' : 'Send now'}</Button>
        </ModalFooter>
      </ComposedModal>

      <DangerConfirmModal
        open={!!withdrawing}
        label="Withdraw announcement"
        heading={`Withdraw "${withdrawing?.title ?? ''}"?`}
        consequences={[
          <>It disappears from everyone's inbox, including people who have already read it.</>,
          <>You'll need to write a new announcement to send it again.</>,
        ]}
        confirmLabel="Yes, withdraw"
        cancelLabel="No, keep it"
        countdown={3}
        onCancel={() => setWithdrawing(null)}
        onConfirm={async () => {
          await notificationRepository.withdrawAnnouncement(organisationId, withdrawing!.id);
          setWithdrawing(null);
          setFlash('Announcement withdrawn.');
        }}
      />
    </>
  );
}
