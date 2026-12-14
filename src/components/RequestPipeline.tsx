import { ProgressIndicator, ProgressStep, Tag } from '@carbon/react';
import type { DataRequest, RequestStatus } from '../types/requests';
import { REQUEST_STATUS } from '../types/requests';

/** Which pipeline step each status sits on, and whether that step failed */
const STEP: Record<RequestStatus, { index: number; invalid?: boolean }> = {
  submitted: { index: 1 },
  inReview: { index: 1 },
  moreInfo: { index: 1, invalid: true },
  approved: { index: 3 },
  rejected: { index: 2, invalid: true },
  fulfilled: { index: 4 },
  withdrawn: { index: 1, invalid: true },
};

export function RequestStatusTag({ status }: { status: RequestStatus }) {
  const s = REQUEST_STATUS[status];
  return <Tag type={s.tag} size="sm">{s.label}</Tag>;
}

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Pipeline progress (Submitted → Owner review → Decision → Delivered) plus the event history. */
export default function RequestPipeline({ request, showHistory = true }: { request: DataRequest; showHistory?: boolean }) {
  const { index, invalid } = STEP[request.status];
  const reviewLabel = request.status === 'moreInfo' ? 'Waiting for you' : request.status === 'withdrawn' ? 'Withdrawn' : 'Owner review';
  const decisionLabel = request.status === 'rejected' ? 'Declined' : 'Decision';

  return (
    <div className="req-pipeline">
      <ProgressIndicator currentIndex={index} spaceEqually className="req-pipeline__steps">
        <ProgressStep label="Submitted" secondaryLabel={fmt(request.createdAt).split(',')[0]} />
        <ProgressStep label={reviewLabel} invalid={index === 1 && invalid} secondaryLabel={request.custodian.organisation} />
        <ProgressStep label={decisionLabel} invalid={index === 2 && invalid} />
        <ProgressStep label="Data delivered" />
      </ProgressIndicator>

      {showHistory && (
        <ol className="req-pipeline__history" aria-label="Request history">
          {[...request.history].reverse().map((e, i) => (
            <li key={i}>
              <div className="req-pipeline__event">
                <RequestStatusTag status={e.status} />
                <span>{e.by}</span>
                <span className="req-pipeline__when">{fmt(e.at)}</span>
              </div>
              {e.note && <p className="req-pipeline__note">{e.note}</p>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
