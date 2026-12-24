import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { useAction } from '../hooks';
import { CursorIcon, LogoMark } from '../icons';

// only paths inside this site are allowed as the place to return to
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/');

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { user, login, signup } = useAuth();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const { busy, error, run } = useAction();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  if (user) return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(async () => {
      if (mode === 'login') await login(email, password);
      else await signup(name, email, password);
      return true;
    });
    if (ok) navigate(next, { replace: true });
  };

  const joining = next.startsWith('/join/');
  const other = `${mode === 'login' ? '/signup' : '/login'}${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`;
  return (
    <div className="auth-shell">
      <main className="auth-main">
        <div className="auth-form-wrap">
          <header>
            <span className="brand"><LogoMark />Mirro</span>
            <h1>{mode === 'login' ? 'Log in to your boards' : 'Create your account'}</h1>
            <p className="muted">
              {joining ? 'Someone shared a board with you. ' : ''}
              {mode === 'login' ? 'Pick up where your team left off.' : 'Run your next retro, brainstorm or design review together.'}
            </p>
          </header>
          <form onSubmit={submit} className="auth-form">
            {mode === 'signup' && (
              <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoComplete="name" /></label>
            )}
            <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" inputMode="email" /></label>
            <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'signup' ? 8 : 1} maxLength={72} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} aria-describedby={mode === 'signup' ? 'password-hint' : undefined} />
              {mode === 'signup' && <small id="password-hint" className="muted">At least 8 characters.</small>}
            </label>
            {error && <div className="notice"><p role="alert" className="error">{error}</p></div>}
            <button className="primary block" disabled={busy} aria-busy={busy}>
              {busy && <span className="spinner on-accent" aria-hidden="true" />}
              {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}
            </button>
          </form>
          <p className="auth-switch">
            {mode === 'login' ? 'New here? ' : 'Already have an account? '}
            <Link to={other}>{mode === 'login' ? 'Sign up' : 'Log in'}</Link>
          </p>
        </div>
      </main>
      <BoardPreview />
    </div>
  );
}

// a still picture of a board in use: a retro frame, live cursors and the AI grouping notes
function BoardPreview() {
  return (
    <aside className="auth-art" aria-hidden="true">
      <div className="frame" style={{ left: '12%', top: '16%', width: '46%', height: '46%' }}><span>Sprint 14 retro</span></div>
      <div className="note" style={{ left: '15%', top: '21%', background: 'var(--note-yellow)', transform: 'rotate(-2deg)' }}>
        Share links made onboarding easy<small>Went well</small>
      </div>
      <div className="note" style={{ left: '35%', top: '27%', background: 'var(--note-mint)', transform: 'rotate(1.5deg)' }}>
        Offline edits merged without a fight<small>Went well</small>
      </div>
      <div className="note" style={{ left: '63%', top: '22%', background: 'var(--note-coral)', transform: 'rotate(2.5deg)' }}>
        Too many tabs during planning<small>To improve</small>
      </div>
      <div className="note" style={{ left: '58%', top: '58%', background: 'var(--note-blue)', transform: 'rotate(-1.5deg)' }}>
        Try a 10-minute silent brainstorm first<small>Action · Priya</small>
      </div>
      <span className="ai-chip" style={{ left: '14%', top: '68%' }}>
        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3M5 5l2 2M13 13l2 2M15 5l-2 2M7 13l-2 2" /></svg>
        AI grouped 6 notes into 2 themes
      </span>
      <div className="cursor" style={{ left: '50%', top: '48%' }}>
        <CursorIcon color="#7c3aed" /><span style={{ background: '#7c3aed' }}>Priya</span>
      </div>
      <div className="cursor" style={{ left: '30%', top: '80%' }}>
        <CursorIcon color="#c2410c" /><span style={{ background: '#c2410c' }}>Sam</span>
      </div>
    </aside>
  );
}
