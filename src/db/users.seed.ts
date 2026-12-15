/**
 * Fictitious demo accounts for the mock database (local development only).
 * Passwords are hashed on first load; replace this file when the real
 * identity provider / users table is connected.
 */
import type { Role } from '../types/auth';

export interface SeedUser {
  email: string;
  password: string;
  name: string;
  organisation: string;
  position: string;
  role: Role;
}

export const SEED_USERS: SeedUser[] = [
  {
    email: 'admin@datahub.example.ke', password: 'Admin#2026', name: 'Demo Administrator',
    organisation: 'National Mapping Office (sample)', position: 'Portal administrator', role: 'admin',
  },
  {
    email: 'steward@datahub.example.ke', password: 'Steward#2026', name: 'Demo Data Steward',
    organisation: 'National Mapping Office (sample)', position: 'Metadata steward', role: 'steward',
  },
  {
    email: 'provider@datahub.example.ke', password: 'Provider#2026', name: 'Demo Data Provider',
    organisation: 'Environmental Monitoring Centre (sample)', position: 'GIS analyst', role: 'publisher',
  },
  {
    email: 'viewer@datahub.example.ke', password: 'Viewer#2026', name: 'Demo Data User',
    organisation: 'University Research Group (sample)', position: 'Researcher', role: 'viewer',
  },
];
