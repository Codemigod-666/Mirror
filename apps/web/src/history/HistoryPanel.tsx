import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { BoardObject } from '../canvas/doc';
import { CloseIcon } from '../icons';
import { useAction } from '../hooks';
import { ErrorNotice, Skeleton } from '../ui';
import { BoardPreview } from './BoardPreview';

type Version = { id: string; createdAt: string; objectCount: number; restoredFrom: string | null; authors: { id: string; name: string }[] };
const PAGE = 30;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const names = (v: Version) => (v.authors.length ? v.authors.map((a) => a.name).join(', ') : 'Changed through the API');

// The versions of a board: save one, look at one, go back to one. A restore is a normal live edit, so
// everyone sees it at once, and the board just before it is saved as a version too.
export function HistoryPanel({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const base = `/api/boards/${boardId}/versions`;
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState<Version | null>(null);
  const [objects, setObjects] = useState<BoardObject[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const action = useAction();
  const preview = useRef<HTMLElement>(null);

  const load = useCallback(
    async (before?: string) => {
      try {
        const r = await api<{ versions: Version[] }>('GET', `${base}?limit=${PAGE}${before ? `&before=${before}` : ''}`);
        setVersions((v) => (before && v ? [...v, ...r.versions] : r.versions));
        setMore(r.versions.length === PAGE);
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [base],
  );
  useEffect(() => void load(), [load]);

  const save = () =>
    action.run(async () => {
      const r = await api<{ version: string | null }>('POST', base);
      setNote(r.version ? 'Version saved.' : 'Nothing has changed since the last version.');
      await load();
    });
  const close = () => {
    setOpen(null);
    setObjects(null);
    setConfirming(false);
  };
  const show = (v: Version) => {
    close();
    setNote('');
    setOpen(v);
    void action.run(async () => setObjects((await api<{ objects: BoardObject[] }>('GET', `${base}/${v.id}`)).objects));
  };
  const restore = (v: Version) =>
    action.run(async () => {
      await api('POST', `${base}/${v.id}/restore`);
      setNote(`Restored the version from ${when(v.createdAt)}. The board as it was before is in the list too.`);
      close();
      await load();
    });

  useEffect(() => {
    if (!open) return;
    preview.current?.focus();
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open]);

  return (
    <>
      {open && (
        <section ref={preview} tabIndex={-1} className="version-preview" aria-label={`Version from ${when(open.createdAt)}`} data-testid="version-preview">
          <header className="row">
            <span className="grow">Version from <strong>{when(open.createdAt)}</strong> {open.authors.length > 0 && <span className="muted small">by {names(open)}</span>}</span>
            {confirming ? (
              <>
                <span className="small">Replace the board for everyone?</span>
                <button className="primary" disabled={action.busy} onClick={() => void restore(open)}>{action.busy ? 'Restoring…' : 'Yes, restore'}</button>
                <button disabled={action.busy} onClick={() => setConfirming(false)}>Cancel</button>
              </>
            ) : (
              <>
                <button className="primary" disabled={!objects} onClick={() => setConfirming(true)}>Restore this version</button>
                <button onClick={close}>Back to the board</button>
              </>
            )}
          </header>
          {objects ? <BoardPreview objects={objects} /> : !action.error && <Skeleton label="Loading version" rows={3} />}
        </section>
      )}
      <aside className="side-panel" aria-label="Version history" data-testid="history-panel">
        <header>
          <h2 className="grow">Version history</h2>
          <button className="sm" disabled={action.busy} onClick={() => void save()}>Save version</button>
          <button className="ghost sm" aria-label="Close history" onClick={onClose}><CloseIcon /></button>
        </header>
        <div className="panel-body">
          <p className="small muted" role="status">{note || 'Versions are also saved by themselves while people work.'}</p>
          {action.error && <ErrorNotice message={action.error} />}
          {error && <ErrorNotice message={error} onRetry={() => void load()} />}
          {!versions && !error && <Skeleton label="Loading versions" rows={4} />}
          {versions?.length === 0 && <p className="muted small">No versions yet. Save one before a big change.</p>}
          {!!versions?.length && (
            <ol className="versions">
              {versions.map((v) => (
                <li key={v.id}>
                  <button className="version" data-testid="version" aria-pressed={open?.id === v.id} onClick={() => show(v)}>
                    <strong>{when(v.createdAt)}</strong>
                    <span className="small">{names(v)}</span>
                    <span className="muted small">{v.objectCount} {v.objectCount === 1 ? 'object' : 'objects'}{v.restoredFrom && ', after a restore'}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          {more && <button className="sm" onClick={() => void load(versions!.at(-1)!.id)}>Show older versions</button>}
        </div>
      </aside>
    </>
  );
}
