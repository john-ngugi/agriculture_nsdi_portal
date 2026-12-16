import type { Role } from './auth';

export interface Organisation {
  id: string;
  name: string;
  description?: string;
  website?: string;
  /** #rrggbb, used as a decorative stripe */
  accent?: string;
  /** Address of the logo picture */
  logo?: string;
}

/** Roles an organisational admin can give; superadmins are made by superadmins only */
export const MEMBER_ROLES = ['viewer', 'publisher', 'orgAdmin'] as const satisfies readonly Role[];
export type MemberRole = (typeof MEMBER_ROLES)[number];

export interface Invitation {
  id: string;
  email: string;
  role: MemberRole;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  state: 'open' | 'accepted' | 'cancelled' | 'expired';
}

/** What someone holding an invitation link sees */
export interface InvitationDetails {
  email: string;
  role: MemberRole;
  invitedBy: string;
  organisation: Organisation;
}
