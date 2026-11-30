import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ComposedModal, InlineLoading, ModalBody, ModalFooter, ModalHeader } from '@carbon/react';
import { CloseFilled, WarningAltFilled } from '@carbon/icons-react';

interface Props {
  open: boolean;
  /** Small label above the heading, e.g. "Delete dataset" */
  label: string;
  /** The question, e.g. 'Delete "Road network"?' */
  heading: string;
  /** What will happen — one consequence per item */
  consequences: ReactNode[];
  /** Optional summary of the thing being affected */
  details?: { term: string; value: ReactNode }[];
  confirmLabel: string;
  cancelLabel?: string;
  /** Seconds before the destructive button unlocks */
  countdown?: number;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

/**
 * Confirmation for irreversible actions. The safe choice ("No") is the
 * highlighted, focused default; the destructive button stays locked until a
 * countdown finishes, and Esc / backdrop / × all mean "No".
 */
export default function DangerConfirmModal({
  open, label, heading, consequences, details, confirmLabel, cancelLabel = 'No, keep it', countdown = 5, onConfirm, onCancel,
}: Props) {
  const [remaining, setRemaining] = useState(countdown);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const noRef = useRef<HTMLButtonElement>(null);

  // Restart the countdown every time the modal opens
  useEffect(() => {
    if (!open) return;
    setRemaining(countdown);
    setBusy(false);
    setError(undefined);
    const t = window.setInterval(() => setRemaining((r) => (r > 0 ? r - 1 : 0)), 1000);
    // focus the safe option once the modal has rendered
    const f = window.setTimeout(() => noRef.current?.focus(), 50);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(f);
    };
  }, [open, countdown]);

  const locked = remaining > 0;

  async function confirm() {
    if (locked || busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Nothing was changed.');
      setBusy(false);
    }
  }

  return (
    <ComposedModal
      open={open}
      danger
      size="sm"
      preventCloseOnClickOutside={busy}
      onClose={() => {
        if (busy) return false;
        onCancel();
        return true;
      }}
      aria-label={heading}
      className="danger-modal"
    >
      <ModalHeader label={label} title={heading} closeModal={onCancel} />
      <ModalBody>
        <div className="danger-modal__body">
          <p className="danger-modal__lead">
            <WarningAltFilled size={20} className="danger-modal__icon" aria-hidden="true" />
            <span>
              <strong>This can't be undone.</strong> Are you sure? Here is what will happen:
            </span>
          </p>
          <ul className="danger-modal__list">
            {consequences.map((c, i) => (
              <li key={i}>
                <CloseFilled size={16} aria-hidden="true" />
                <span>{c}</span>
              </li>
            ))}
          </ul>
          {details && (
            <dl className="danger-modal__details">
              {details.map((d) => (
                <div key={d.term}>
                  <dt>{d.term}</dt>
                  <dd>{d.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {error && <p className="danger-modal__error" role="alert">{error}</p>}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button ref={noRef} kind="primary" onClick={onCancel} disabled={busy} data-modal-primary-focus>
          {cancelLabel}
        </Button>
        <Button kind="danger" onClick={confirm} disabled={locked || busy} aria-describedby="danger-countdown">
          {busy ? (
            <InlineLoading description="Deleting…" />
          ) : locked ? (
            <span id="danger-countdown">
              {confirmLabel} ({remaining})
            </span>
          ) : (
            confirmLabel
          )}
        </Button>
      </ModalFooter>
      <span className="cds--visually-hidden" aria-live="polite">
        {locked ? `${confirmLabel} available in ${remaining} seconds` : `${confirmLabel} is now available`}
      </span>
    </ComposedModal>
  );
}
