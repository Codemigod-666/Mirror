import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { LogOutIcon, LogoMark } from '../icons';
import { Avatar } from '../ui';

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <>
      <a href="#content" className="skip-link">Skip to content</a>
      <header className="topbar">
        <Link to="/" className="brand"><LogoMark />Mirro</Link>
        <span className="grow" />
        {user && (
          <span className="who" title={user.email}>
            <Avatar name={user.name} id={user.id} />
            <span className="who-name">{user.name}</span>
          </span>
        )}
        <button className="ghost" onClick={() => { logout(); navigate('/login'); }}><LogOutIcon />Log out</button>
      </header>
      <div id="content" tabIndex={-1}>{children}</div>
    </>
  );
}
