/**
 * Health checks for the OGC services that distribute datahub data.
 *
 * - Real mode (VITE_OGC_BASE_URL / VITE_OGC_API_URL set): requests each service's
 *   capabilities document / collections list, times it and checks the response
 *   is the expected document (not an error page or ServiceException).
 * - Simulated mode (no servers configured yet): plausible values so the
 *   dashboard can be designed and reviewed. Clearly labelled in the UI.
 *
 * Uptime needs check history, which belongs on the server (e.g. a scheduled
 * probe writing to the DB); in real mode it is shown once that API exists.
 */
import { OGC_CONFIGURED, SERVICES, serviceRootUrl, type DataType, type ServiceProtocol } from './services';

export type HealthStatus = 'operational' | 'degraded' | 'down';

export interface ServiceHealth {
  protocol: ServiceProtocol;
  dataType: DataType;
  status: HealthStatus;
  latencyMs?: number;
  /** % over the last 30 days */
  uptime30d?: number;
  message: string;
  checkedAt: string;
  url: string;
}

export const SERVICE_ORDER: { protocol: ServiceProtocol; dataType: DataType }[] = [
  { protocol: 'OGC:WMS', dataType: 'raster' },
  { protocol: 'OGC:WCS', dataType: 'raster' },
  { protocol: 'OGCAPI:Processes', dataType: 'raster' },
  { protocol: 'OGC:WFS', dataType: 'vector' },
  { protocol: 'OGCAPI:Features', dataType: 'vector' },
];

/** Responses slower than this are "degraded" */
export const SLOW_MS = 1500;
const TIMEOUT_MS = 8000;

/** What a healthy response must contain */
const EXPECT: Record<ServiceProtocol, RegExp> = {
  'OGC:WMS': /WMS_Capabilities|WMT_MS_Capabilities/,
  'OGC:WCS': /Capabilities/,
  'OGC:WFS': /WFS_Capabilities/,
  'OGCAPI:Features': /"collections"\s*:/,
  'OGCAPI:Processes': /"processes"\s*:/,
};

async function probe(protocol: ServiceProtocol, dataType: DataType): Promise<ServiceHealth> {
  const url = serviceRootUrl(protocol);
  const checkedAt = new Date().toISOString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    const body = await res.text();
    const latencyMs = Math.round(performance.now() - t0);
    if (!res.ok) return { protocol, dataType, url, checkedAt, latencyMs, status: 'down', message: `HTTP ${res.status} ${res.statusText}` };
    if (/ServiceException|ExceptionReport/.test(body)) {
      return { protocol, dataType, url, checkedAt, latencyMs, status: 'degraded', message: 'Service returned an exception report' };
    }
    if (!EXPECT[protocol].test(body)) {
      return { protocol, dataType, url, checkedAt, latencyMs, status: 'degraded', message: 'Unexpected response (not a capabilities document)' };
    }
    return {
      protocol, dataType, url, checkedAt, latencyMs,
      status: latencyMs > SLOW_MS ? 'degraded' : 'operational',
      message: latencyMs > SLOW_MS ? 'Responding slowly' : 'Responding normally',
    };
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === 'AbortError';
    return {
      protocol, dataType, url, checkedAt, status: 'down',
      message: timedOut ? `No response within ${TIMEOUT_MS / 1000} s` : 'Unreachable (network error or CORS not enabled on the server)',
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Simulated health: stable per service, with a little latency jitter per check. */
function simulate(protocol: ServiceProtocol, dataType: DataType): ServiceHealth {
  const base: Record<ServiceProtocol, { latency: number; uptime: number }> = {
    'OGC:WMS': { latency: 180, uptime: 99.95 },
    'OGC:WCS': { latency: 1850, uptime: 99.42 }, // shows what a slow service looks like
    'OGC:WFS': { latency: 240, uptime: 99.9 },
    'OGCAPI:Features': { latency: 130, uptime: 99.98 },
    'OGCAPI:Processes': { latency: 310, uptime: 99.87 },
  };
  const b = base[protocol];
  const latencyMs = Math.round(b.latency * (0.85 + Math.random() * 0.3));
  const slow = latencyMs > SLOW_MS;
  return {
    protocol, dataType, url: serviceRootUrl(protocol), checkedAt: new Date().toISOString(), latencyMs,
    uptime30d: b.uptime,
    status: slow ? 'degraded' : 'operational',
    message: slow ? 'Responding slowly (large coverage requests)' : 'Responding normally',
  };
}

export async function checkAllServices(): Promise<ServiceHealth[]> {
  if (!OGC_CONFIGURED) {
    await new Promise((r) => setTimeout(r, 400));
    return SERVICE_ORDER.map((s) => simulate(s.protocol, s.dataType));
  }
  return Promise.all(SERVICE_ORDER.map((s) => probe(s.protocol, s.dataType)));
}

export const serviceLabel = (p: ServiceProtocol) => SERVICES[p];
