import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, getToken, setToken, setUnauthorizedHandler } from './api';

export type User = { id: string; email: string; name: string };
type AuthState = {
  user: User | null;
  loading: boolean;
  login(email: string, password: string): Promise<void>;
  signup(name: string, email: string, password: string): Promise<void>;
  logout(): void;
};

const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!!getToken());

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!getToken()) return;
    api<{ user: User }>('GET', '/api/me')
      .then((r) => setUser(r.user))
      .catch(() => setToken(null))
      .finally(() => setLoading(false));
  }, [logout]);

  const finish = (r: { token: string; user: User }) => {
    setToken(r.token);
    setUser(r.user);
  };

  const value: AuthState = {
    user,
    loading,
    logout,
    login: async (email, password) => finish(await api('POST', '/api/auth/login', { email, password })),
    signup: async (name, email, password) => finish(await api('POST', '/api/auth/register', { name, email, password })),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// pages that need a login; the visitor comes back here after logging in
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <p className="center muted">Loading…</p>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}
