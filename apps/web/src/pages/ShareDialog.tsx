import { useState } from 'react';
import { api } from '../api';
import { useAction } from '../hooks';

// Only shown to board owners; the server checks the role again.
export function ShareDialog({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const [role, setRole] = useState<'editor' | 'commenter' | 'viewer'>('viewer');
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAction();

  const create = () =>
    run(async () => {
      const r = await api<{ token: string }>('POST', `/api/boards/${boardId}/share`, { role });
      setLink(`${location.origin}/join/${r.token}`);
      setCopied(false);
    });

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      /* the link is selectable in the box */
    }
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
        <button className="primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create link'}</button>
        {link && (
          <div className="stack">
            <input readOnly value={link} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
            <button onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
          </div>
        )}
        {error && <p role="alert" className="error">{error}</p>}
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
