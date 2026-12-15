import { useCallback, useEffect, useState } from 'react';
import { Button, SkeletonText, Tag } from '@carbon/react';
import { CheckmarkFilled, ErrorFilled, Renew, WarningAltFilled } from '@carbon/icons-react';
import { DATA_TYPE_LABEL, OGC_CONFIGURED, SERVICES } from '../lib/services';
import { SERVICE_ORDER, SLOW_MS, checkAllServices, type HealthStatus, type ServiceHealth } from '../lib/serviceHealth';
import { formatNumber } from '../lib/format';

const REFRESH_MS = 60_000;

const STATUS: Record<HealthStatus, { label: string; tag: 'green' | 'warm-gray' | 'red'; Icon: typeof CheckmarkFilled; cls: string }> = {
  operational: { label: 'Operational', tag: 'green', Icon: CheckmarkFilled, cls: 'ok' },
  degraded: { label: 'Degraded', tag: 'warm-gray', Icon: WarningAltFilled, cls: 'warn' },
  down: { label: 'Down', tag: 'red', Icon: ErrorFilled, cls: 'down' },
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function ServiceStatusPanel() {
  const [health, setHealth] = useState<ServiceHealth[] | null>(null);
  const [checking, setChecking] = useState(false);

  const run = useCallback(async () => {
    setChecking(true);
    setHealth(await checkAllServices());
    setChecking(false);
  }, []);

  useEffect(() => {
    run();
    const t = window.setInterval(run, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [run]);

  const worst: HealthStatus | null = health
    ? health.some((h) => h.status === 'down') ? 'down' : health.some((h) => h.status === 'degraded') ? 'degraded' : 'operational'
    : null;
  const summary =
    worst === 'operational' ? 'All services operational'
      : worst === 'degraded' ? `${health!.filter((h) => h.status === 'degraded').length} service(s) degraded`
        : worst === 'down' ? `${health!.filter((h) => h.status === 'down').length} service(s) down` : 'Checking services…';

  return (
    <div className="svc-status">
      <div className={`svc-status__summary svc-status__summary--${worst ? STATUS[worst].cls : 'none'}`}>
        {worst && (() => {
          const { Icon } = STATUS[worst];
          return <Icon size={20} aria-hidden="true" />;
        })()}
        <span className="svc-status__summary-text">{summary}</span>
        <span className="svc-status__checked">
          {health ? `Checked ${time(health[0].checkedAt)}` : ''}
        </span>
        <Button kind="ghost" size="sm" hasIconOnly renderIcon={Renew} iconDescription="Check now" tooltipPosition="left"
          onClick={run} disabled={checking} />
      </div>

      <ul className="svc-status__list" aria-busy={checking}>
        {SERVICE_ORDER.map(({ protocol, dataType }) => {
          const h = health?.find((x) => x.protocol === protocol);
          const s = h ? STATUS[h.status] : null;
          return (
            <li key={protocol} className="svc-status__row">
              <span className={`svc-status__icon svc-status__icon--${s?.cls ?? 'none'}`}>
                {s ? <s.Icon size={20} aria-hidden="true" /> : null}
              </span>
              <div className="svc-status__main">
                <div className="svc-status__name">
                  {DATA_TYPE_LABEL[dataType]} · {SERVICES[protocol].short}
                </div>
              </div>
              {h ? (
                <dl className="svc-status__metrics">
                  <div>
                    <dt>Response</dt>
                    <dd className={h.latencyMs && h.latencyMs > SLOW_MS ? 'svc-status__slow' : undefined}>
                      {h.latencyMs !== undefined ? `${formatNumber(h.latencyMs)} ms` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>Uptime 30d</dt>
                    <dd>{h.uptime30d !== undefined ? `${h.uptime30d.toFixed(2)}%` : '—'}</dd>
                  </div>
                </dl>
              ) : (
                <SkeletonText width="120px" />
              )}
              {s ? <Tag type={s.tag} size="sm" title={h!.message}>{s.label}</Tag> : <Tag type="gray" size="sm">Checking</Tag>}
            </li>
          );
        })}
      </ul>

      <div className="svc-status__note">
        {OGC_CONFIGURED ? (
          <>Checked every minute.</>
        ) : (
          <>
            <Tag type="outline" size="sm">Simulated</Tag> No map server connected yet.
          </>
        )}
      </div>
    </div>
  );
}
