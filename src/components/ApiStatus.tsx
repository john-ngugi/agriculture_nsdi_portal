import { useEffect, useState } from 'react';
import { InlineNotification } from '@carbon/react';
import { API_STATUS, fetchConfig } from '../db/http';
import { NOTIFICATIONS_CHANGED } from '../db/notifications';
import { DATASETS_CHANGED } from '../db/repository';
import { REQUESTS_CHANGED } from '../db/requests';

/** Shown while the API can't be reached; checks again every few seconds and then refreshes the page's data. */
export default function ApiStatus() {
  const [down, setDown] = useState(false);

  useEffect(() => {
    const onStatus = (e: Event) => {
      const ok = (e as CustomEvent<boolean>).detail;
      setDown(!ok);
      if (ok) [DATASETS_CHANGED, REQUESTS_CHANGED, NOTIFICATIONS_CHANGED].forEach((n) => window.dispatchEvent(new Event(n)));
    };
    window.addEventListener(API_STATUS, onStatus);
    return () => window.removeEventListener(API_STATUS, onStatus);
  }, []);

  useEffect(() => {
    if (!down) return;
    const t = window.setInterval(() => fetchConfig().catch(() => {}), 4000);
    return () => window.clearInterval(t);
  }, [down]);

  if (!down) return null;
  return (
    <InlineNotification kind="error" lowContrast hideCloseButton title="Can't reach the Agric CoP server."
      subtitle="Data may be missing or out of date. Trying to reconnect…" />
  );
}
