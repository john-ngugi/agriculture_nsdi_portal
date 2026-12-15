/** Datahub roles, lowest → highest privilege */
export const ROLES = ['viewer', 'publisher', 'steward', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_INFO: Record<Role, { label: string; description: string }> = {
  viewer: { label: 'Data user', description: 'Browse the catalogue and use OGC services with an API key.' },
  publisher: { label: 'Data provider', description: 'Upload datasets and submit metadata for review.' },
  steward: { label: 'Data steward', description: 'Review, approve and reject submitted datasets.' },
  admin: { label: 'Administrator', description: 'Full access, including deleting records.' },
};

export const hasRole = (user: { role: Role } | null | undefined, min: Role) =>
  !!user && ROLES.indexOf(user.role) >= ROLES.indexOf(min);

export interface User {
  id: string;
  email: string;
  name: string;
  organisation: string;
  position?: string;
  phone?: string;
  role: Role;
  createdAt: string;
  lastLoginAt?: string;
}

/** Stored user row — never leaves the repository */
export interface UserRow extends User {
  passwordSalt: string;
  passwordHash: string;
}

export const API_SCOPES = [
  { id: 'catalogue:read', label: 'Catalogue (read)', description: 'Search records and download ISO 19139 metadata (CSW / REST).' },
  { id: 'services:read', label: 'OGC services (read)', description: 'WMS, WCS, WFS and OGC API – Features requests.' },
  { id: 'processes:execute', label: 'Processing (execute)', description: 'Run raster processes (zonal statistics, clip, NDVI…) via OGC API – Processes.' },
  { id: 'datasets:write', label: 'Datasets (write)', description: 'Upload datasets and metadata programmatically.', minRole: 'publisher' as Role },
] as const;
export type ApiScope = (typeof API_SCOPES)[number]['id'];

export interface ApiKey {
  id: string;
  userId: string;
  name: string;
  /** First characters of the key, shown so users can recognise it */
  prefix: string;
  /** SHA-256 of the full key — the key itself is shown once and never stored */
  hash: string;
  scopes: ApiScope[];
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export type ApiKeyStatus = 'active' | 'expired' | 'revoked';

export const keyStatus = (k: ApiKey): ApiKeyStatus =>
  k.revokedAt ? 'revoked' : k.expiresAt && new Date(k.expiresAt) < new Date() ? 'expired' : 'active';
