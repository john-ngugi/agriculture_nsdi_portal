/**
 * Accounts, sessions and API keys. The session is an HTTP-only cookie this code can't read;
 * passwords are hashed (Argon2id) and API keys stored as hashes by the server.
 */
import type { ApiKey, ApiScope, Role, User } from '../types/auth';
import { api, ApiError } from './http';

export { ApiError as AuthError };

export const PASSWORD_RULES = 'At least 10 characters, with upper- and lower-case letters, a number and a symbol.';
export const passwordOk = (p: string) =>
  p.length >= 10 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);

export const authRepository = {
  // ---------- sessions ----------
  login: (email: string, password: string, remember: boolean) =>
    api<User>('/auth/login', { method: 'POST', body: { email, password, remember } }),
  logout: () => api('/auth/logout', { method: 'POST' }),
  currentUser: () => api<User | null>('/auth/me'),

  // ---------- forgotten passwords ----------
  /** Emails a reset link if the account exists; the answer is the same either way. */
  requestPasswordReset: (email: string) => api('/auth/password-reset', { method: 'POST', body: { email } }),
  checkResetLink: (token: string) => api('/auth/password-reset/check', { method: 'POST', body: { token } }),
  resetPassword: (token: string, password: string) =>
    api('/auth/password-reset/confirm', { method: 'POST', body: { token, password } }),

  // ---------- own account ----------
  register: (input: { email: string; password: string; name: string; organisation: string; role: Role }) =>
    api<User>('/auth/register', { method: 'POST', body: input }),
  updateProfile: (patch: Pick<User, 'name' | 'organisation' | 'position' | 'phone'>) =>
    api<User>('/account/profile', { method: 'PUT', body: patch }),
  changePassword: (current: string, next: string) => api('/account/password', { method: 'PUT', body: { current, next } }),

  // ---------- API keys ----------
  listKeys: () => api<ApiKey[]>('/account/keys'),
  /** Returns the plain key exactly once; only its hash is stored. */
  createKey: (name: string, scopes: ApiScope[], expiresInDays?: number) =>
    api<{ key: ApiKey; secret: string }>('/account/keys', { method: 'POST', body: { name, scopes, expiresInDays } }),
  revokeKey: (keyId: string) => api(`/account/keys/${keyId}`, { method: 'DELETE' }),
};
