/**
 * Mock identity store (localStorage). Mirrors what a real backend would do —
 * salted password hashes, API keys stored as hashes and shown once — so the UI
 * can be pointed at a real `AuthRepository` (FastAPI + OAuth2/Keycloak) later.
 *
 * NOTE: browser-side SHA-256 is for the mock only. The real server must use a
 * slow password hash (Argon2id/bcrypt) and issue HTTP-only session cookies.
 */
import type { ApiKey, ApiScope, Role, User, UserRow } from '../types/auth';
import { SEED_USERS } from './users.seed';

const USERS = 'nsdi.mockdb.users.v1';
const KEYS = 'nsdi.mockdb.apikeys.v1';
const SESSION = 'nsdi.session';
const SESSION_HOURS = 8;

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const randomToken = (bytes: number) => {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const delay = (ms = 250) => new Promise((r) => setTimeout(r, ms));

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

const strip = ({ passwordHash: _h, passwordSalt: _s, ...u }: UserRow): User => u;

export class AuthError extends Error {}

export const PASSWORD_RULES = 'At least 10 characters, with upper- and lower-case letters, a number and a symbol.';
export const passwordOk = (p: string) =>
  p.length >= 10 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);

class LocalAuthRepository {
  private ready: Promise<void>;

  constructor() {
    this.ready = this.seed();
  }

  private async seed() {
    if (load<UserRow[] | null>(USERS, null)) return;
    const rows = await Promise.all(
      SEED_USERS.map(async (s, i): Promise<UserRow> => {
        const salt = randomToken(12);
        return {
          id: `user-${i + 1}`, email: s.email, name: s.name, organisation: s.organisation, position: s.position,
          role: s.role, createdAt: '2026-01-15T08:00:00Z', passwordSalt: salt, passwordHash: await sha256(salt + s.password),
        };
      }),
    );
    save(USERS, rows);
  }

  private async users() {
    await this.ready;
    return load<UserRow[]>(USERS, []);
  }

  // ---------- sessions ----------
  async login(email: string, password: string, remember: boolean): Promise<User> {
    await delay(400);
    const rows = await this.users();
    const row = rows.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
    // Same message for unknown email and wrong password — don't reveal which accounts exist
    if (!row || (await sha256(row.passwordSalt + password)) !== row.passwordHash) {
      throw new AuthError('Incorrect email or password.');
    }
    row.lastLoginAt = new Date().toISOString();
    save(USERS, rows);
    const session = JSON.stringify({ userId: row.id, expires: Date.now() + SESSION_HOURS * 3600_000 });
    try {
      (remember ? localStorage : sessionStorage).setItem(SESSION, session);
      (remember ? sessionStorage : localStorage).removeItem(SESSION);
    } catch {
      /* ignore */
    }
    return strip(row);
  }

  logout() {
    try {
      localStorage.removeItem(SESSION);
      sessionStorage.removeItem(SESSION);
    } catch {
      /* ignore */
    }
  }

  async currentUser(): Promise<User | null> {
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(SESSION) ?? localStorage.getItem(SESSION);
    } catch {
      return null;
    }
    if (!raw) return null;
    const { userId, expires } = JSON.parse(raw) as { userId: string; expires: number };
    if (Date.now() > expires) {
      this.logout();
      return null;
    }
    const row = (await this.users()).find((u) => u.id === userId);
    return row ? strip(row) : null;
  }

  // ---------- accounts ----------
  async register(input: { email: string; password: string; name: string; organisation: string; role: Role }): Promise<User> {
    await delay(400);
    const rows = await this.users();
    if (rows.some((u) => u.email.toLowerCase() === input.email.trim().toLowerCase())) {
      throw new AuthError('An account with this email already exists.');
    }
    if (!passwordOk(input.password)) throw new AuthError(PASSWORD_RULES);
    const salt = randomToken(12);
    const row: UserRow = {
      id: crypto.randomUUID(), email: input.email.trim(), name: input.name.trim(), organisation: input.organisation.trim(),
      role: input.role === 'publisher' ? 'publisher' : 'viewer', // higher roles are granted by an admin only
      createdAt: new Date().toISOString(), passwordSalt: salt, passwordHash: await sha256(salt + input.password),
    };
    save(USERS, [...rows, row]);
    return strip(row);
  }

  async updateProfile(id: string, patch: Pick<User, 'name' | 'organisation' | 'position' | 'phone'>): Promise<User> {
    await delay();
    const rows = await this.users();
    const row = rows.find((u) => u.id === id);
    if (!row) throw new AuthError('Account not found.');
    Object.assign(row, patch);
    save(USERS, rows);
    return strip(row);
  }

  async changePassword(id: string, current: string, next: string) {
    await delay(400);
    const rows = await this.users();
    const row = rows.find((u) => u.id === id);
    if (!row || (await sha256(row.passwordSalt + current)) !== row.passwordHash) {
      throw new AuthError('Current password is incorrect.');
    }
    if (!passwordOk(next)) throw new AuthError(PASSWORD_RULES);
    row.passwordSalt = randomToken(12);
    row.passwordHash = await sha256(row.passwordSalt + next);
    save(USERS, rows);
  }

  // ---------- API keys ----------
  async listKeys(userId: string): Promise<ApiKey[]> {
    await delay(120);
    return load<ApiKey[]>(KEYS, [])
      .filter((k) => k.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Returns the plain key exactly once; only its hash is stored. */
  async createKey(userId: string, name: string, scopes: ApiScope[], expiresInDays?: number): Promise<{ key: ApiKey; secret: string }> {
    await delay(300);
    const secret = `nsdi_${randomToken(24)}`;
    const key: ApiKey = {
      id: crypto.randomUUID(), userId, name: name.trim(), prefix: secret.slice(0, 12), hash: await sha256(secret), scopes,
      createdAt: new Date().toISOString(),
      expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86400_000).toISOString() : undefined,
    };
    save(KEYS, [key, ...load<ApiKey[]>(KEYS, [])]);
    return { key, secret };
  }

  async revokeKey(userId: string, keyId: string) {
    await delay(150);
    save(
      KEYS,
      load<ApiKey[]>(KEYS, []).map((k) => (k.id === keyId && k.userId === userId ? { ...k, revokedAt: new Date().toISOString() } : k)),
    );
  }
}

export const authRepository = new LocalAuthRepository();
