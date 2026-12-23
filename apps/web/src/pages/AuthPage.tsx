import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth';
import { useAction } from '../hooks';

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

  const other = `${mode === 'login' ? '/signup' : '/login'}${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`;
  return (
    <main className="auth">
      <h1>Mirro</h1>
      <p className="muted">{mode === 'login' ? 'Log in to your boards.' : 'Create your account.'}</p>
      <form onSubmit={submit} className="card stack">
        {mode === 'signup' && (
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoComplete="name" /></label>
        )}
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'signup' ? 8 : 1} maxLength={72} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          {mode === 'signup' && <small className="muted">At least 8 characters.</small>}
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}</button>
      </form>
      <p className="muted">
        {mode === 'login' ? 'New here? ' : 'Already have an account? '}
        <Link to={other}>{mode === 'login' ? 'Sign up' : 'Log in'}</Link>
      </p>
    </main>
  );
}
