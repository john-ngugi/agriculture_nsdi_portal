/** Organisations, their members and invitations. Who may do what is decided by the server. */
import { useEffect, useState } from 'react';
import type { User } from '../types/auth';
import type { Invitation, InvitationDetails, MemberRole, Organisation } from '../types/organisations';
import { api } from './http';

export const ORGANISATIONS_CHANGED = 'kadh:organisations-changed';
const changed = <T>(value: T): T => {
  window.dispatchEvent(new Event(ORGANISATIONS_CHANGED));
  return value;
};

export const organisationRepository = {
  list: () => api<Organisation[]>('/organisations'),
  add: (name: string) => api<Organisation>('/organisations', { method: 'POST', body: { name } }).then(changed),
  setBranding: (id: string, b: Pick<Organisation, 'description' | 'website' | 'accent'>) =>
    api<Organisation>(`/organisations/${id}`, { method: 'PUT', body: b }).then(changed),
  setLogo: (id: string, file: File) => api<Organisation>(`/organisations/${id}/logo`, { method: 'PUT', body: file }).then(changed),
  removeLogo: (id: string) => api<Organisation>(`/organisations/${id}/logo`, { method: 'DELETE' }).then(changed),

  members: (id: string) => api<User[]>(`/organisations/${id}/members`),
  /** Confirms the person's membership and, if given, sets their role */
  updateMember: (id: string, userId: string, role?: MemberRole) =>
    api<User>(`/organisations/${id}/members/${userId}`, { method: 'PATCH', body: { role } }),
  removeMember: (id: string, userId: string) => api(`/organisations/${id}/members/${userId}`, { method: 'DELETE' }),

  invitations: (id: string) => api<Invitation[]>(`/organisations/${id}/invitations`),
  /** Returns the link exactly once; only its hash is stored. The part after # is never sent to web servers or their logs. */
  async invite(id: string, email: string, role: MemberRole): Promise<string> {
    const { token } = await api<{ token: string }>(`/organisations/${id}/invitations`, { method: 'POST', body: { email, role } });
    return `${window.location.origin}/join#${token}`;
  },
  cancelInvitation: (id: string, invitationId: string) => api(`/organisations/${id}/invitations/${invitationId}`, { method: 'DELETE' }),

  lookUpInvitation: (token: string) => api<InvitationDetails>('/invitations/lookup', { method: 'POST', body: { token } }),
  acceptInvitation: (token: string, account?: { name: string; password: string }) =>
    api<User>('/invitations/accept', { method: 'POST', body: { token, ...account } }),

  // ---------- superadmins ----------
  allUsers: () => api<User[]>('/users'),
  updateUser: (userId: string, patch: { role?: User['role']; organisationVerified?: boolean }) =>
    api<User>(`/users/${userId}`, { method: 'PATCH', body: patch }).then(changed),
};

export function useOrganisations(): Organisation[] {
  const [rows, setRows] = useState<Organisation[]>([]);
  useEffect(() => {
    const load = () => organisationRepository.list().then(setRows, () => {});
    load();
    window.addEventListener(ORGANISATIONS_CHANGED, load);
    return () => window.removeEventListener(ORGANISATIONS_CHANGED, load);
  }, []);
  return rows;
}
