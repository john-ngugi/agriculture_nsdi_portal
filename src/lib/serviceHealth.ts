/**
 * Service status for the dashboard. The API checks every service itself (GET /api/status): the browser
 * can't reach most OGC servers (cross-site rules), and only the server can see its database, file storage
 * and mail server. Nothing here is simulated: an unconfigured service says so.
 */
import { api } from '../db/http';
import type { DataType, ServiceProtocol } from './services';

export type HealthStatus = 'operational' | 'degraded' | 'down' | 'notConfigured' | 'unknown';

export interface ServiceHealth {
  /** api | database | storage | email, or an OGC protocol */
  id: string;
  /** Portal services carry a name; OGC services are named from SERVICES */
  name?: string;
  group: 'portal' | 'data';
  dataType?: DataType;
  status: HealthStatus;
  latencyMs?: number;
  message: string;
}

export interface StatusReport {
  checkedAt: string;
  services: ServiceHealth[];
}

/** Responses slower than this are "degraded" (SLOW_MS in backend/app/status.py) */
export const SLOW_MS = 1500;

export const PORTAL_SERVICES: { id: string; name: string }[] = [
  { id: 'api', name: 'Portal API' },
  { id: 'database', name: 'Database' },
  { id: 'storage', name: 'File storage (NAS)' },
  { id: 'email', name: 'Email (password reset)' },
];

export const DATA_SERVICES: { id: ServiceProtocol; dataType: DataType }[] = [
  { id: 'OGC:WMS', dataType: 'raster' },
  { id: 'OGC:WCS', dataType: 'raster' },
  { id: 'OGCAPI:Processes', dataType: 'raster' },
  { id: 'OGC:WFS', dataType: 'vector' },
  { id: 'OGCAPI:Features', dataType: 'vector' },
];

/** When the API itself can't be reached, nothing behind it can be known either */
function unreachable(): StatusReport {
  const unknown = (id: string, group: ServiceHealth['group']): ServiceHealth => ({
    id, group, status: id === 'api' ? 'down' : 'unknown', message: id === 'api' ? 'Not answering' : 'Unknown while the API is down',
  });
  return {
    checkedAt: new Date().toISOString(),
    services: [...PORTAL_SERVICES.map((s) => unknown(s.id, 'portal')), ...DATA_SERVICES.map((s) => unknown(s.id, 'data'))],
  };
}

export async function checkAllServices(): Promise<StatusReport> {
  try {
    return await api<StatusReport>('/status');
  } catch {
    return unreachable();
  }
}
