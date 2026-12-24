import { Link, useParams } from 'react-router-dom';
import { Suspense, lazy, useEffect, useState } from 'react';
import { ApiError, api, type BoardItem, type Role } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Shell } from './Shell';
import { ShareDialog } from './ShareDialog';
import type { ConnectionStatus, SyncedBoard } from '../canvas/board';
import { openBoard } from '../canvas/connect';
import { loadCanvas } from '../canvas/speed/preload';

// the board list starts loading this while idle (loadCanvas.whenIdle), so it is often ready here
const CanvasView = lazy(loadCanvas);
// how often the page asks for the user's role again, so a role change while the board is open
// switches the canvas between editing and read-only (the server enforces it within 3 s anyway)
const ROLE_CHECK_MS = 10_000;

const STATUS_TEXT: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  online: 'Live',
  offline: 'Offline, reconnecting…',
  denied: 'No access',
};

export function BoardPage() {
  const { boardId } = useParams();
  const { user } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api<{ board: BoardItem & { workspace_id: string } }>('GET', `/api/boards/${boardId}`), [boardId]);
  const [sharing, setSharing] = useState(false);
  const [role, setRole] = useState<Role | null>(null);
  const [live, setLive] = useState<SyncedBoard | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const board = data?.board;

  useEffect(() => setRole(board?.role ?? null), [board]);

  // the live connection and the canvas code start loading at once, next to the board request
  useEffect(() => {
    if (!boardId || !user) return;
    void loadCanvas();
    const b = openBoard(boardId, { id: user.id, name: user.name });
    setLive(b);
    setStatus(b.status);
    const off = b.onStatus(setStatus);
    return () => {
      off();
      b.destroy();
      setLive(null);
    };
  }, [boardId, user?.id]);

  useEffect(() => {
    if (!board) return;
    const t = setInterval(() => {
      api<{ board: BoardItem }>('GET', `/api/boards/${board.id}`)
        .then((r) => setRole(r.board.role))
        .catch((e) => {
          if (e instanceof ApiError && e.status === 404) setRole(null);
        });
    }, ROLE_CHECK_MS);
    return () => clearInterval(t);
  }, [board?.id]);

  const readOnly = role !== 'owner' && role !== 'editor';
  const denied = status === 'denied' || (board && !role);

  return (
    <Shell>
      <main className="board-page">
        {loading && <p className="muted page">Loading board…</p>}
        {error && (
          <div className="stack page">
            <p role="alert" className="error">{error === 'Board not found' ? 'This board does not exist or you do not have access.' : error}</p>
            <Link to="/">Back to my boards</Link>
          </div>
        )}
        {board && (
          <>
            <div className="row board-bar">
              <Link to={`/w/${board.workspace_id}`}>← Workspace</Link>
              <h1 className="grow">{board.title}</h1>
              <span className={`status status-${status}`} data-testid="connection-status" role="status">{STATUS_TEXT[status]}</span>
              <span className="badge" data-testid="board-role">{role ?? board.role}</span>
              {readOnly && !denied && (
                <span className="muted small" data-testid="read-only">
                  {role === 'commenter' ? 'View and comment only' : 'View only'}
                </span>
              )}
              {role === 'owner' && <button onClick={() => setSharing(true)}>Share</button>}
            </div>
            {denied ? (
              <div className="card empty-canvas" role="alert">
                <p>You no longer have access to this board.</p>
                <Link to="/">Back to my boards</Link>
              </div>
            ) : (
              <div className="canvas" data-testid="canvas">
                {live && (
                  <Suspense fallback={<p className="muted page">Loading canvas…</p>}>
                    <CanvasView key={`${board.id}:${user?.id}`} board={live} readOnly={readOnly} />
                  </Suspense>
                )}
              </div>
            )}
            {sharing && role === 'owner' && <ShareDialog boardId={board.id} onClose={() => setSharing(false)} onAccessChanged={reload} />}
          </>
        )}
      </main>
    </Shell>
  );
}
