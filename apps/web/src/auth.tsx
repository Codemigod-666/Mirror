import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, ApiError, getToken, setToken, setUnauthorizedHandler } from './api';
import { testUser } from './test-token';
import { ScreenMessage } from './ui';

export type User = { id: string; email: string; name: string };
type AuthState = {
  user: User | null;
  loading: boolean;
  // set when /api/me failed for a reason other than a bad token; the token is kept
  error: string | null;
  retry(): void;
  login(email: string, password: string): Promise<void>;
  signup(name: string, email: string, password: string): Promise<void>;
  logout(): void;
};

const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(testUser);
  const [loading, setLoading] = useState(!testUser && !!getToken());
  const [error, setError] = useState<string | null>(null);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setError(null);
  }, []);

  // only a 401 ends the session; a server restart or network error keeps the token so a retry or reload works
  const loadMe = useCallback(() => {
    if (!getToken()) return setLoading(false);
    setLoading(true);
    setError(null);
    api<{ user: User }>('GET', '/api/me')
      .then((r) => setUser(r.user))
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) logout();
        else setError('Cannot reach Mirro right now. You are still logged in.');
      })
      .finally(() => setLoading(false));
  }, [logout]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!testUser) loadMe();
  }, [logout, loadMe]);

  const finish = (r: { token: string; user: User }) => {
    setToken(r.token);
    setUser(r.user);
    setError(null);
  };

  const value: AuthState = {
    user,
    loading,
    error,
    retry: loadMe,
    logout,
    login: async (email, password) => finish(await api('POST', '/api/auth/login', { email, password })),
    signup: async (name, email, password) => finish(await api('POST', '/api/auth/register', { name, email, password })),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// pages that need a login; the visitor comes back here after logging in
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, error, retry } = useAuth();
  const loc = useLocation();
  if (loading) {
    return (
      <ScreenMessage>
        <div className="row" role="status"><span className="spinner" aria-hidden="true" /><span className="muted">Loading…</span></div>
      </ScreenMessage>
    );
  }
  if (!user && error) {
    return (
      <ScreenMessage>
        <h1>Could not load your account</h1>
        <p role="alert" className="error">{error}</p>
        <button className="primary" onClick={retry}>Retry</button>
      </ScreenMessage>
    );
  }
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}
