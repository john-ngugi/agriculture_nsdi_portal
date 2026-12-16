import { useCallback, useEffect, useState } from 'react';
import { Button, FileUploader, InlineNotification, TextArea } from '@carbon/react';
import { Checkmark, Close, Delivery, Help, Play } from '@carbon/icons-react';
import { useAuth } from '../auth';
import { requestRepository, REQUESTS_CHANGED } from '../db/requests';
import type { DataRequest, RequestStatus } from '../types/requests';
import { hasRole } from '../types/auth';
import RequestList from '../components/RequestList';
import { formatNumber } from '../lib/format';

/** Data owner inbox (superadmins see every organisation's): review raw-data requests and move them through the pipeline. */
export default function DataRequests() {
  const { user } = useAuth();
  const [requests, setRequests] = useState<DataRequest[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [extracts, setExtracts] = useState<Record<string, File | undefined>>({});
  const [busy, setBusy] = useState<string>();
  const [flash, setFlash] = useState<string>();

  const load = useCallback(() => user && requestRepository.inbox().then(setRequests, () => {}), [user]);
  useEffect(() => {
    load();
    window.addEventListener(REQUESTS_CHANGED, load);
    return () => window.removeEventListener(REQUESTS_CHANGED, load);
  }, [load]);

  if (!user) return null;

  async function act(r: DataRequest, to: RequestStatus, message: string) {
    setErrors((e) => ({ ...e, [r.id]: '' }));
    setBusy(r.id);
    try {
      if (to === 'fulfilled') await requestRepository.deliver(r.id, notes[r.id], extracts[r.id]);
      else await requestRepository.transition(r.id, to, notes[r.id]);
      setNotes((n) => ({ ...n, [r.id]: '' }));
      setFlash(`${r.reference}: ${message}`);
    } catch (e) {
      setErrors((x) => ({ ...x, [r.id]: e instanceof Error ? e.message : 'Something went wrong.' }));
    } finally {
      setBusy(undefined);
    }
  }

  const count = (s: RequestStatus[]) => requests.filter((r) => s.includes(r.status)).length;
  const kpis = [
    { label: 'New', value: count(['submitted']), note: 'Waiting for a first look' },
    { label: 'In review', value: count(['inReview']), note: 'Being assessed' },
    { label: 'Waiting on requester', value: count(['moreInfo']), note: 'You asked a question' },
    { label: 'To deliver', value: count(['approved']), note: 'Approved, data not sent yet' },
  ];

  return (
    <>
      <div className="page-header">
        <h1>Data requests</h1>
        <p>
          Requests for raw data from datasets {hasRole(user, 'admin') ? 'in Agric CoP' : `owned by ${user.organisation}`}.
          Requesters are notified at each step; anything you write in a note is shared with them.
        </p>
      </div>

      <section className="kpi-grid" aria-label="Request summary">
        {kpis.map((k) => (
          <div className="kpi" key={k.label}>
            <div className="kpi__label">{k.label}</div>
            <div className="kpi__value">{formatNumber(k.value)}</div>
            <div className="kpi__note">{k.note}</div>
          </div>
        ))}
      </section>

      {flash && (
        <div style={{ marginBottom: 16 }}>
          <InlineNotification kind="success" lowContrast title="Request updated." subtitle={flash} onClose={() => setFlash(undefined)} />
        </div>
      )}

      <RequestList
        title="Incoming requests"
        description="Expand a request to see the requester's details and purpose, then decide."
        requests={requests}
        counterpart="requester"
        emptyText="No data requests yet."
        renderActions={(r) => {
          const open = ['submitted', 'inReview', 'moreInfo', 'approved'].includes(r.status);
          if (!open) return null;
          const note = notes[r.id] ?? '';
          return (
            <div className="req-form">
              {r.status !== 'approved' && (
                <TextArea
                  id={`note-${r.id}`}
                  labelText="Note to the requester"
                  helperText="Required when asking for more information or declining. Optional otherwise (e.g. conditions of use)."
                  rows={3}
                  value={note}
                  onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                />
              )}
              {r.status === 'approved' && (
                <FileUploader
                  labelTitle={r.area.scope === 'all' ? 'Data file (optional)' : 'Data file'}
                  labelDescription={r.area.scope === 'all'
                    ? 'Leave empty to send the file that was uploaded with this dataset, or attach a converted copy. Zip several files together.'
                    : `Attach the extract for ${r.area.counties.join(', ')}. The full dataset is not sent, because only part of it was requested.`}
                  buttonLabel="Choose file"
                  buttonKind="tertiary"
                  size="md"
                  filenameStatus="edit"
                  iconDescription="Remove file"
                  onChange={(e) => {
                    const file = (e.target as HTMLInputElement).files?.[0];
                    setExtracts((x) => ({ ...x, [r.id]: file }));
                  }}
                  onDelete={() => setExtracts((x) => ({ ...x, [r.id]: undefined }))}
                />
              )}
              {r.status === 'approved' && (
                <TextArea
                  id={`note-${r.id}`}
                  labelText="Delivery note (optional)"
                  helperText="e.g. what was clipped or converted. A download link valid for 30 days is generated."
                  rows={2}
                  value={note}
                  onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                />
              )}
              {errors[r.id] && <InlineNotification kind="error" lowContrast hideCloseButton title={errors[r.id]} />}
              <div className="req-detail__actions">
                {r.status === 'submitted' && (
                  <Button kind="secondary" size="md" renderIcon={Play} disabled={busy === r.id} onClick={() => act(r, 'inReview', 'marked as in review.')}>
                    Start review
                  </Button>
                )}
                {(r.status === 'submitted' || r.status === 'inReview') && (
                  <>
                    <Button kind="tertiary" size="md" renderIcon={Help} disabled={busy === r.id} onClick={() => act(r, 'moreInfo', 'question sent to the requester.')}>
                      Ask for more info
                    </Button>
                    <Button kind="primary" size="md" renderIcon={Checkmark} disabled={busy === r.id} onClick={() => act(r, 'approved', 'approved.')}>
                      Approve
                    </Button>
                  </>
                )}
                {r.status === 'approved' && (
                  <Button kind="primary" size="md" renderIcon={Delivery} disabled={busy === r.id} onClick={() => act(r, 'fulfilled', 'data delivered; download link sent.')}>
                    {busy === r.id ? 'Sending…' : 'Deliver data'}
                  </Button>
                )}
                {r.status !== 'approved' && (
                  <Button kind="danger--ghost" size="md" renderIcon={Close} disabled={busy === r.id} onClick={() => act(r, 'rejected', 'declined.')}>
                    Decline
                  </Button>
                )}
              </div>
            </div>
          );
        }}
      />
    </>
  );
}
