import { useCallback, useEffect, useState } from 'react';
import { Button, InlineNotification, TextArea } from '@carbon/react';
import { Reply } from '@carbon/icons-react';
import { useAuth } from '../auth';
import { requestRepository, REQUESTS_CHANGED } from '../db/requests';
import type { DataRequest } from '../types/requests';
import { OPEN_STATUSES } from '../types/requests';
import RequestList from './RequestList';
import DangerConfirmModal from './DangerConfirmModal';

/** Requester view: track own requests, answer the owner's questions, withdraw. */
export default function MyRequests() {
  const { user } = useAuth();
  const [requests, setRequests] = useState<DataRequest[]>([]);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [withdrawing, setWithdrawing] = useState<DataRequest | null>(null);

  const load = useCallback(() => user && requestRepository.mine(user.id).then(setRequests), [user]);
  useEffect(() => {
    load();
    window.addEventListener(REQUESTS_CHANGED, load);
    return () => window.removeEventListener(REQUESTS_CHANGED, load);
  }, [load]);

  if (!user) return null;

  async function act(r: DataRequest, to: 'inReview' | 'withdrawn', note?: string) {
    setError(undefined);
    try {
      await requestRepository.transition(r.id, to, user!, note);
      setReplies((x) => ({ ...x, [r.id]: '' }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  }

  return (
    <>
      {error && <InlineNotification kind="error" lowContrast title={error} onClose={() => setError(undefined)} />}
      <RequestList
        title="My data requests"
        description="Raw data you have asked data owners for. Expand a request to see its progress."
        requests={requests}
        counterpart="custodian"
        emptyText="You haven't requested any data yet. Use “Request raw data” on a published dataset."
        renderActions={(r) => (
          <>
            {r.status === 'moreInfo' && (
              <div className="req-form">
                <TextArea id={`reply-${r.id}`} labelText={`Reply to ${r.custodian.organisation}`} rows={3}
                  value={replies[r.id] ?? ''} onChange={(e) => setReplies((x) => ({ ...x, [r.id]: e.target.value }))} />
              </div>
            )}
            {OPEN_STATUSES.includes(r.status) && (
              <div className="req-detail__actions">
                {r.status === 'moreInfo' && (
                  <Button kind="primary" size="md" renderIcon={Reply} disabled={!(replies[r.id] ?? '').trim()}
                    onClick={() => act(r, 'inReview', replies[r.id])}>
                    Send reply
                  </Button>
                )}
                <Button kind="danger--tertiary" size="md" onClick={() => setWithdrawing(r)}>Withdraw request</Button>
              </div>
            )}
          </>
        )}
      />
      <DangerConfirmModal
        open={!!withdrawing}
        label="Withdraw request"
        heading={`Withdraw ${withdrawing?.reference ?? ''}?`}
        consequences={[
          <>The data owner stops working on your request for “{withdrawing?.datasetTitle}”.</>,
          <>You'll need to submit a new request if you still want the data.</>,
        ]}
        confirmLabel="Yes, withdraw"
        cancelLabel="No, keep my request"
        countdown={3}
        onCancel={() => setWithdrawing(null)}
        onConfirm={async () => {
          await act(withdrawing!, 'withdrawn', 'Withdrawn by the requester.');
          setWithdrawing(null);
        }}
      />
    </>
  );
}
