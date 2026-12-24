import { useEffect, useRef } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';

export function JoinPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { error, run } = useAction();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // React strict mode runs effects twice in development
    started.current = true;
    void run(async () => {
      const r = await api<{ boardId: string }>('POST', `/api/share/${token}/join`);
      navigate(`/b/${r.boardId}`, { replace: true });
    });
  }, [token]);

  if (error) {
    return (
      <main className="auth">
        <h1>Could not open the link</h1>
        <p role="alert" className="error">{error === 'Link not found' ? 'This link is invalid or has expired. Ask the board owner for a new one.' : error}</p>
        <Link to="/">Go to my boards</Link>
      </main>
    );
  }
  return <p className="center muted">Joining the board…</p>;
}
