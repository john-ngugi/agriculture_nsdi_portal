/** Datahub roles, lowest → highest privilege */
export const ROLES = ['viewer', 'publisher', 'orgAdmin', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_INFO: Record<Role, { label: string; description: string }> = {
  viewer: { label: 'Data user', description: 'Browse the catalogue and use OGC services with an API key.' },
  publisher: { label: 'Data provider', description: 'Upload datasets and submit metadata for review.' },
  orgAdmin: { label: 'Organisational admin', description: "Manage one organisation's members, branding, announcements and data approvals." },
  admin: { label: 'Superadmin', description: 'System-wide access to every organisation.' },
};

export const hasRole = (user: { role: Role } | null | undefined, min: Role) =>
  !!user && ROLES.indexOf(user.role) >= ROLES.indexOf(min);

/** Mirrors the server's rule: superadmins manage every organisation, organisational admins only their own */
export const manages = (user: User | null | undefined, organisation: string) =>
  hasRole(user, 'admin') || (hasRole(user, 'orgAdmin') && !!user?.organisationVerified && user.organisation === organisation);

export interface User {
  id: string;
  email: string;
  name: string;
  organisation: string;
  /** One of its administrators confirmed this person belongs to the organisation; needed to act for it as data owner */
  organisationVerified: boolean;
  position?: string;
  phone?: string;
  role: Role;
  createdAt: string;
  lastLoginAt?: string;
}

export const API_SCOPES = [
  { id: 'catalogue:read', label: 'Catalogue (read)', description: 'Search records and download ISO 19139 metadata (CSW / REST).' },
  { id: 'services:read', label: 'OGC services (read)', description: 'WMS, WCS, WFS and OGC API – Features requests.' },
  { id: 'processes:execute', label: 'Processing (execute)', description: 'Run raster processes (zonal statistics, clip, NDVI…) via OGC API – Processes.' },
  { id: 'datasets:write', label: 'Datasets (write)', description: 'Upload datasets and metadata programmatically.', minRole: 'publisher' as Role },
] as const;
export type ApiScope = (typeof API_SCOPES)[number]['id'];

/** Active keys per person, enforced by the server */
export const MAX_API_KEYS = 4;

export interface ApiKey {
  id: string;
  userId: string;
  name: string;
  /** First characters of the key, shown so users can recognise it */
  prefix: string;
  scopes: ApiScope[];
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export type ApiKeyStatus = 'active' | 'expired' | 'revoked';

export const keyStatus = (k: ApiKey): ApiKeyStatus =>
  k.revokedAt ? 'revoked' : k.expiresAt && new Date(k.expiresAt) < new Date() ? 'expired' : 'active';
