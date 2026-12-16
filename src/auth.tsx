import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { InlineNotification, Loading } from '@carbon/react';
import { authRepository } from './db/auth';
import { API_STATUS } from './db/http';
import { DATASETS_CHANGED } from './db/repository';
import { hasRole, ROLE_INFO, type Role, type User } from './types/auth';

interface AuthCtx {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string, remember: boolean) => Promise<User>;
  logout: () => void;
  setUser: (u: User) => void;
}

const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = () => authRepository.currentUser().then(setUser, () => {}).finally(() => setLoading(false));
    load();
    const onStatus = (e: Event) => {
      if ((e as CustomEvent<boolean>).detail) load(); // the API is back: the session may have changed meanwhile
    };
    window.addEventListener(API_STATUS, onStatus);
    return () => window.removeEventListener(API_STATUS, onStatus);
  }, []);

  // Which unpublished datasets are visible depends on who is signed in
  const userId = user?.id;
  useEffect(() => {
    window.dispatchEvent(new Event(DATASETS_CHANGED));
  }, [userId]);

  const login = useCallback(async (email: string, password: string, remember: boolean) => {
    const u = await authRepository.login(email, password, remember);
    setUser(u);
    return u;
  }, []);

  const logout = useCallback(() => {
    // Only show "signed out" once the server has ended the session
    authRepository.logout().then(() => setUser(null), () => {});
  }, []);

  return <Ctx.Provider value={{ user, loading, login, logout, setUser }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

/** Route guard: sends anonymous users to /login and blocks insufficient roles. */
export function RequireAuth({ children, role = 'viewer' }: { children: ReactNode; role?: Role }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading withOverlay={false} />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (!hasRole(user, role)) {
    return (
      <InlineNotification
        kind="warning"
        lowContrast
        hideCloseButton
        title="You don't have access to this page."
        subtitle={`It requires the ${ROLE_INFO[role].label} role or higher. Your role is ${ROLE_INFO[user.role].label}. Contact the Agric CoP administrator to request access.`}
      />
    );
  }
  return <>{children}</>;
}
