import type { ReactNode } from 'react';
import type { Role } from './api';

// placeholder bars while a list loads; the label is read by screen readers
export function Skeleton({ label, rows = 3, tall = false }: { label: string; rows?: number; tall?: boolean }) {
  return (
    <div className={`skeleton${tall ? ' rows' : ''}`} role="status" aria-live="polite">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-bar" style={tall ? undefined : { width: `${90 - i * 18}%` }} />
      ))}
    </div>
  );
}

// a load error with a way to try again
export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="notice">
      <p role="alert" className="error">{message}</p>
      {onRetry && <button className="sm" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function RoleBadge({ role, testId }: { role: Role; testId?: string }) {
  return <span className={`badge role-${role}`} data-testid={testId}>{role}</span>;
}

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
const tone = (key: string) => [...key].reduce((n, c) => n + c.charCodeAt(0), 0) % 4;

export function Avatar({ name, id }: { name: string; id?: string }) {
  return <span className="avatar" data-tone={tone(id ?? name)} aria-hidden="true">{initials(name)}</span>;
}

// full-screen message for loading, errors and redirects outside the app shell
export function ScreenMessage({ children }: { children: ReactNode }) {
  return (
    <main className="screen-message">
      <div>{children}</div>
    </main>
  );
}
