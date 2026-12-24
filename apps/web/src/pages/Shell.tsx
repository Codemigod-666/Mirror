import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand">Mirro</Link>
        <span className="grow" />
        <span className="muted who">{user?.name}</span>
        <button onClick={() => { logout(); navigate('/login'); }}>Log out</button>
      </header>
      {children}
    </>
  );
}
