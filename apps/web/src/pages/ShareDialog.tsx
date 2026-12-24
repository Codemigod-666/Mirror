import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, ROLES, type Role } from '../api';
import { useAuth } from '../auth';
import { useAction, useLoad } from '../hooks';
import { CheckIcon, CopyIcon, ShareIcon } from '../icons';
import { Avatar, ErrorNotice, RoleBadge, Skeleton } from '../ui';

type Person = { userId: string; name: string; email?: string; role: Role; boardRole: Role | null; workspaceRole: Role | null; guest: boolean };
type ShareLink = { id: string; token: string; role: Role; createdAt: string; expiresAt: string | null; expired: boolean; createdBy: string };

const linkUrl = (token: string) => `${location.origin}/join/${token}`;

// Only shown to board owners; the server checks the role again on every call.
// onAccessChanged runs when the owner changes their own role, so the page can re-read it.
export function ShareDialog({ boardId, onClose, onAccessChanged }: { boardId: string; onClose: () => void; onAccessChanged?: () => void }) {
  const { user } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const [role, setRole] = useState<'editor' | 'commenter' | 'viewer'>('viewer');
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const people = useLoad(() => api<{ members: Person[] }>('GET', `/api/boards/${boardId}/members`), [boardId]);
  const links = useLoad(() => api<{ links: ShareLink[] }>('GET', `/api/boards/${boardId}/share`), [boardId]);

  // a modal <dialog> traps focus and closes on Escape. The layout-effect cleanup runs before React removes
  // the node, and focus goes back explicitly to whatever opened the dialog (usually the Share button).
  useLayoutEffect(() => {
    const d = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (d && !d.open) d.showModal();
    return () => {
      d?.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);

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
    <dialog
      ref={ref}
      className="sheet"
      aria-label="Share board"
      aria-describedby="share-help"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="sheet-head">
        <h2>Share this board</h2>
        <p id="share-help" className="muted small">Anyone with the link who logs in gets the role you pick.</p>
      </div>

      <div className="sheet-body">
        <section className="sheet-section" aria-label="New link">
          <div className="link-maker">
            <label>
              Role for people who open the link
              <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                <option value="editor">Editor – can change the board</option>
                <option value="commenter">Commenter – can comment</option>
                <option value="viewer">Viewer – can only look</option>
              </select>
            </label>
            <button className="primary" onClick={create} disabled={busy}><ShareIcon />{busy ? 'Working…' : 'Create link'}</button>
          </div>
          {link && (
            <div className="link-result">
              <input readOnly value={link} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
              <button onClick={() => copy(link)}>
                {copied === link ? <><CheckIcon />Copied</> : <><CopyIcon />Copy link</>}
              </button>
            </div>
          )}
          <p className="visually-hidden" aria-live="polite">{copied ? 'Link copied' : ''}</p>
        </section>

        <section className="sheet-section" aria-label="People with access">
          <h3>People with access</h3>
          {people.loading && !people.data && <Skeleton label="Loading people…" rows={2} tall />}
          {people.error && <ErrorNotice message={people.error} onRetry={people.reload} />}
          {!!people.data?.members.length && (
            <ul className="list">
              {people.data.members.map((p) => (
                <li key={p.userId} className="list-row member-row" data-testid="board-person">
                  <Avatar name={p.name} id={p.userId} />
                  <span className="member-name">
                    <strong>{p.name}{p.userId === user?.id ? ' (you)' : ''}</strong>
                    <span className="meta">
                      {p.email}{p.email ? ' · ' : ''}
                      {p.guest ? <span className="badge">guest</span> : <>workspace: {p.workspaceRole}</>}
                    </span>
                  </span>
                  <span className="member-controls">
                    <select aria-label={`Board role of ${p.name}`} value={p.role} onChange={(e) => changeRole(p, e.target.value as Role)} disabled={busy}>
                      {ROLES.map((r) => <option key={r}>{r}</option>)}
                    </select>
                    {p.guest && <button className="ghost danger" onClick={() => remove(p)} disabled={busy}>Remove</button>}
                    {!p.guest && p.boardRole && p.boardRole !== p.workspaceRole && (
                      <button className="ghost" onClick={() => remove(p)} disabled={busy}>Use workspace role</button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="sheet-section" aria-label="Links to this board">
          <h3>Links to this board</h3>
          {links.loading && !links.data && <Skeleton label="Loading links…" rows={1} tall />}
          {links.error && <ErrorNotice message={links.error} onRetry={links.reload} />}
          {links.data?.links.length === 0 && <p className="muted small">No links yet.</p>}
          {!!links.data?.links.length && (
            <ul className="list">
              {links.data.links.map((l) => (
                <li key={l.id} className="list-row" data-testid="share-link">
                  <RoleBadge role={l.role} />
                  <span className="grow muted small">
                    by {l.createdBy}, {new Date(l.createdAt).toLocaleDateString()}
                    {l.expired ? ', expired' : l.expiresAt ? `, until ${new Date(l.expiresAt).toLocaleString()}` : ''}
                  </span>
                  <button className="ghost sm" onClick={() => copy(linkUrl(l.token))}>{copied === linkUrl(l.token) ? 'Copied' : 'Copy'}</button>
                  <button className="ghost sm danger" onClick={() => deleteLink(l)} disabled={busy} aria-label={`Delete ${l.role} link`}>Delete</button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {error && <ErrorNotice message={error} />}
      </div>

      <div className="sheet-foot">
        <button onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
