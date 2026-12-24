import { useState } from 'react';
import { api, ROLES, type Role } from '../api';
import { useAuth } from '../auth';
import { useAction, useLoad } from '../hooks';

type Person = { userId: string; name: string; email?: string; role: Role; boardRole: Role | null; workspaceRole: Role | null; guest: boolean };
type ShareLink = { id: string; token: string; role: Role; createdAt: string; expiresAt: string | null; expired: boolean; createdBy: string };

const linkUrl = (token: string) => `${location.origin}/join/${token}`;

// Only shown to board owners; the server checks the role again on every call.
// onAccessChanged runs when the owner changes their own role, so the page can re-read it.
export function ShareDialog({ boardId, onClose, onAccessChanged }: { boardId: string; onClose: () => void; onAccessChanged?: () => void }) {
  const { user } = useAuth();
  const [role, setRole] = useState<'editor' | 'commenter' | 'viewer'>('viewer');
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const people = useLoad(() => api<{ members: Person[] }>('GET', `/api/boards/${boardId}/members`), [boardId]);
  const links = useLoad(() => api<{ links: ShareLink[] }>('GET', `/api/boards/${boardId}/share`), [boardId]);

  const create = () =>
    run(async () => {
      const r = await api<{ token: string }>('POST', `/api/boards/${boardId}/share`, { role });
      setLink(linkUrl(r.token));
      setCopied(null);
      links.reload();
    });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
    } catch {
      /* the link is selectable in the box */
    }
  };

  const afterPersonChange = (p: Person) => {
    people.reload();
    if (p.userId === user?.id) onAccessChanged?.();
  };
  const changeRole = (p: Person, next: Role) =>
    run(async () => {
      await api('PATCH', `/api/boards/${boardId}/members/${p.userId}`, { role: next });
      afterPersonChange(p);
    });
  const remove = (p: Person) => {
    const question = p.guest ? `Remove ${p.name} from this board?` : `Give ${p.name} their workspace role (${p.workspaceRole}) on this board again?`;
    if (!confirm(question)) return;
    return run(async () => {
      await api('DELETE', `/api/boards/${boardId}/members/${p.userId}`);
      afterPersonChange(p);
    });
  };
  const deleteLink = (l: ShareLink) => {
    if (!confirm(`Delete this ${l.role} link? Nobody new can join with it. People who already joined keep their access.`)) return;
    return run(async () => {
      await api('DELETE', `/api/boards/${boardId}/share/${l.id}`);
      if (link === linkUrl(l.token)) setLink(null);
      links.reload();
    });
  };

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="card dialog stack" role="dialog" aria-label="Share board" onClick={(e) => e.stopPropagation()}>
        <h2>Share this board</h2>
        <p className="muted">Anyone with the link who logs in gets the role you pick.</p>
        <label>
          Role for people who open the link
          <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            <option value="editor">Editor – can change the board</option>
            <option value="commenter">Commenter – can comment</option>
            <option value="viewer">Viewer – can only look</option>
          </select>
        </label>
        <button className="primary" onClick={create} disabled={busy}>{busy ? 'Working…' : 'Create link'}</button>
        {link && (
          <div className="stack">
            <input readOnly value={link} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
            <button onClick={() => copy(link)}>{copied === link ? 'Copied' : 'Copy link'}</button>
          </div>
        )}

        <section className="stack" aria-label="People with access">
          <h3>People with access</h3>
          {people.loading && !people.data && <p className="muted">Loading people…</p>}
          {people.error && <p role="alert" className="error">{people.error} <button onClick={people.reload}>Retry</button></p>}
          <ul className="plain">
            {people.data?.members.map((p) => (
              <li key={p.userId} className="row wrap member" data-testid="board-person">
                <span className="grow">
                  <strong>{p.name}</strong>{p.userId === user?.id ? ' (you)' : ''}{' '}
                  <span className="muted">{p.email}</span>{' '}
                  {p.guest ? <span className="badge">guest</span> : <span className="muted small">workspace: {p.workspaceRole}</span>}
                </span>
                <select aria-label={`Board role of ${p.name}`} value={p.role} onChange={(e) => changeRole(p, e.target.value as Role)} disabled={busy}>
                  {ROLES.map((r) => <option key={r}>{r}</option>)}
                </select>
                {p.guest && <button onClick={() => remove(p)} disabled={busy}>Remove</button>}
                {!p.guest && p.boardRole && p.boardRole !== p.workspaceRole && (
                  <button onClick={() => remove(p)} disabled={busy}>Use workspace role</button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="stack" aria-label="Links to this board">
          <h3>Links to this board</h3>
          {links.loading && !links.data && <p className="muted">Loading links…</p>}
          {links.error && <p role="alert" className="error">{links.error} <button onClick={links.reload}>Retry</button></p>}
          {links.data?.links.length === 0 && <p className="muted">No links yet.</p>}
          <ul className="plain">
            {links.data?.links.map((l) => (
              <li key={l.id} className="row wrap member" data-testid="share-link">
                <span className="grow">
                  <span className="badge">{l.role}</span>{' '}
                  <span className="muted small">
                    by {l.createdBy}, {new Date(l.createdAt).toLocaleDateString()}
                    {l.expired ? ', expired' : l.expiresAt ? `, until ${new Date(l.expiresAt).toLocaleString()}` : ''}
                  </span>
                </span>
                <button onClick={() => copy(linkUrl(l.token))}>{copied === linkUrl(l.token) ? 'Copied' : 'Copy'}</button>
                <button onClick={() => deleteLink(l)} disabled={busy} aria-label={`Delete ${l.role} link`}>Delete</button>
              </li>
            ))}
          </ul>
        </section>

        {error && <p role="alert" className="error">{error}</p>}
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
