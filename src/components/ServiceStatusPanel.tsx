import { useCallback, useEffect, useState } from 'react';
import { Button, SkeletonText, Tag } from '@carbon/react';
import { CheckmarkFilled, CircleDash, ErrorFilled, Help, Renew, WarningAltFilled } from '@carbon/icons-react';
import { DATA_TYPE_LABEL, SERVICES, type ServiceProtocol } from '../lib/services';
import {
  DATA_SERVICES, PORTAL_SERVICES, SLOW_MS, checkAllServices, type HealthStatus, type ServiceHealth, type StatusReport,
} from '../lib/serviceHealth';
import { formatNumber } from '../lib/format';

const REFRESH_MS = 60_000;

type TagType = 'green' | 'warm-gray' | 'red' | 'gray' | 'cool-gray';
const STATUS: Record<HealthStatus, { label: string; tag: TagType; Icon: typeof CheckmarkFilled; cls: string }> = {
  operational: { label: 'Operational', tag: 'green', Icon: CheckmarkFilled, cls: 'ok' },
  degraded: { label: 'Degraded', tag: 'warm-gray', Icon: WarningAltFilled, cls: 'warn' },
  down: { label: 'Down', tag: 'red', Icon: ErrorFilled, cls: 'down' },
  notConfigured: { label: 'Not configured', tag: 'gray', Icon: CircleDash, cls: 'none' },
  unknown: { label: 'Unknown', tag: 'cool-gray', Icon: Help, cls: 'none' },
};

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One line for the whole card. Services that aren't set up don't count as problems. */
function summarise(services: ServiceHealth[]): { status: HealthStatus; text: string } {
  const count = (s: HealthStatus) => services.filter((h) => h.status === s).length;
  const live = services.filter((h) => h.status !== 'notConfigured');
  if (services.find((h) => h.id === 'api')?.status === 'down') return { status: 'down', text: "Can't reach the portal API" };
  if (count('down')) return { status: 'down', text: `${plural(count('down'), 'service')} down` };
  if (count('degraded')) return { status: 'degraded', text: `${plural(count('degraded'), 'service')} degraded` };
  if (count('unknown')) return { status: 'unknown', text: 'Status unknown' };
  const idle = count('notConfigured');
  return { status: 'operational', text: idle ? `${plural(live.length, 'service')} operational · ${idle} not configured` : 'All services operational' };
}

function Row({ name, h }: { name: string; h?: ServiceHealth }) {
  const s = h ? STATUS[h.status] : null;
  return (
    <li className="svc-status__row">
      <span className={`svc-status__icon svc-status__icon--${s?.cls ?? 'none'}`}>{s ? <s.Icon size={20} aria-hidden="true" /> : null}</span>
      <div className="svc-status__main">
        <div className="svc-status__name">{name}</div>
        {h && <div className="svc-status__meta">{h.message}</div>}
      </div>
      {h ? h.latencyMs === undefined ? <span /> : (
        <dl className="svc-status__metrics">
          <div>
            <dt>Response</dt>
            <dd className={h.latencyMs && h.latencyMs > SLOW_MS ? 'svc-status__slow' : undefined}>
              {formatNumber(h.latencyMs)} ms
            </dd>
          </div>
        </dl>
      ) : (
        <SkeletonText width="80px" />
      )}
      {s ? <Tag type={s.tag} size="sm" title={h!.message}>{s.label}</Tag> : <Tag type="gray" size="sm">Checking</Tag>}
    </li>
  );
}

export default function ServiceStatusPanel() {
  const [report, setReport] = useState<StatusReport | null>(null);
  const [checking, setChecking] = useState(false);

  const run = useCallback(async () => {
    setChecking(true);
    setReport(await checkAllServices());
    setChecking(false);
  }, []);

  useEffect(() => {
    run();
    const t = window.setInterval(run, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [run]);

  const find = (id: string) => report?.services.find((h) => h.id === id);
  const summary = report ? summarise(report.services) : null;

  return (
    <div className="svc-status">
      <div className={`svc-status__summary svc-status__summary--${summary ? STATUS[summary.status].cls : 'none'}`}>
        {summary && (() => {
          const { Icon } = STATUS[summary.status];
          return <Icon size={20} aria-hidden="true" />;
        })()}
        <span className="svc-status__summary-text">{summary?.text ?? 'Checking services…'}</span>
        <span className="svc-status__checked">{report ? `Checked ${time(report.checkedAt)}` : ''}</span>
        <Button kind="ghost" size="sm" hasIconOnly renderIcon={Renew} iconDescription="Check now" tooltipPosition="left"
          onClick={run} disabled={checking} />
      </div>

      <div className="svc-status__groups">
        <section>
          <h3 className="svc-status__group">Portal</h3>
          <ul className="svc-status__list" aria-busy={checking}>
            {PORTAL_SERVICES.map(({ id, name }) => <Row key={id} name={name} h={find(id)} />)}
          </ul>
        </section>
        <section>
          <h3 className="svc-status__group">Data services</h3>
          <ul className="svc-status__list" aria-busy={checking}>
            {DATA_SERVICES.map(({ id, dataType }) => (
              <Row key={id} name={`${DATA_TYPE_LABEL[dataType]} · ${SERVICES[id as ServiceProtocol].short}`} h={find(id)} />
            ))}
          </ul>
        </section>
      </div>

      <div className="svc-status__note">Checked by the portal server; results are at most 30 seconds old and refresh every minute.</div>
    </div>
  );
}
