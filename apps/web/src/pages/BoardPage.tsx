import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ApiError, api, type BoardItem, type Role } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Shell } from './Shell';
import { BoardMenu } from './BoardMenu';
import { ShareDialog } from './ShareDialog';
import type { ConnectionStatus, SyncedBoard } from '../canvas/board';
import { openBoard } from '../canvas/connect';
import type { CanvasHandle } from '../canvas/handle';
import { loadCanvas } from '../canvas/speed/preload';
import { CommentsPanel } from '../comments/CommentsPanel';
import { countByObject } from '../comments/model';
import { useComments } from '../comments/useComments';
import { HistoryPanel } from '../history/HistoryPanel';
import { AiPanel } from '../ai/AiPanel';
import { AiIcon, CommentIcon, HistoryIcon } from '../icons';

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
  const [panel, setPanel] = useState<'comments' | 'history' | 'ai' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // a new number opens the board again with a fresh copy from the server
  const [session, setSession] = useState(0);
  const [canvas, setCanvas] = useState<CanvasHandle | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState<{ id: string; key: number } | null>(null);
  const [params, setParams] = useSearchParams();
  const store = useComments(boardId, live, status, user?.id);
  const board = data?.board;

  // must stay above the next effect, which opens the panel
  useEffect(() => {
    setPanel(null);
    setSelected([]);
  }, [boardId]);

  // /b/<id>?comment=<id>, from a notification: open the panel at that comment, then clean the address
  const wanted = params.get('comment');
  useEffect(() => {
    if (!wanted) return;
    setTarget({ id: wanted, key: Date.now() });
    setPanel('comments');
    setParams({}, { replace: true });
  }, [wanted]);

  const pins = useMemo(
    () => ({
      counts: countByObject(store.comments),
      onOpen: (id: string) => {
        setPanel('comments');
        void canvas?.show(id);
      },
    }),
    [store.comments, canvas],
  );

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
  }, [boardId, user?.id, session]);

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
  // Edits made offline: sent again when the user may still edit, given up (with a message) when not.
  useEffect(() => {
    if (!live || !role || status !== 'online') return;
    if (!readOnly) {
      if (live.restorePending()) setNotice('Changes you made offline are now on the board.');
      return;
    }
    if (!live.dropPending()) return;
    setNotice('You can no longer edit this board. Changes you made offline were not saved.');
    setSession((n) => n + 1);
  }, [live, status, role, readOnly]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(t);
  }, [notice]);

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
              <h1 className="grow" title={board.title}>{board.title}</h1>
              <span className={`status status-${status}`} data-testid="connection-status" role="status">{STATUS_TEXT[status]}</span>
              <span className="badge" data-testid="board-role">{role ?? board.role}</span>
              {readOnly && !denied && (
                <span className="muted small" data-testid="read-only">
                  {role === 'commenter' ? 'View and comment only' : 'View only'}
                </span>
              )}
              {!denied && (
                <button aria-pressed={panel === 'comments'} onClick={() => setPanel((p) => (p === 'comments' ? null : 'comments'))}>
                  <CommentIcon />Comments
                  {store.comments.some((c) => !c.deleted) && <span className="count" data-testid="comment-count">{store.comments.filter((c) => !c.deleted).length}</span>}
                </button>
              )}
              {!denied && !readOnly && (
                <button aria-pressed={panel === 'ai'} onClick={() => setPanel((p) => (p === 'ai' ? null : 'ai'))}><AiIcon />AI</button>
              )}
              {!denied && !readOnly && (
                <button aria-pressed={panel === 'history'} onClick={() => setPanel((p) => (p === 'history' ? null : 'history'))}><HistoryIcon />History</button>
              )}
              {!denied && <BoardMenu title={board.title} canvas={canvas} canEdit={!readOnly} onNotice={setNotice} />}
              {role === 'owner' && <button onClick={() => setSharing(true)}>Share</button>}
            </div>
            {denied ? (
              <div className="card empty-canvas" role="alert">
                <p>You no longer have access to this board.</p>
                <Link to="/">Back to my boards</Link>
              </div>
            ) : (
              <div className="board-body">
              <div className="canvas" data-testid="canvas">
                {live && (
                  <Suspense fallback={<p className="muted page">Loading canvas…</p>}>
                    <CanvasView key={`${board.id}:${user?.id}:${session}`} board={live} readOnly={readOnly} pins={pins} onReady={setCanvas} onSelect={setSelected} onNotice={setNotice} />
                  </Suspense>
                )}
              </div>
              {status === 'offline' && (
                <p className="board-notice" role="status" data-testid="offline-notice">
                  You are offline.{!readOnly && ' You can keep working: your changes are kept in this browser and sent when you are back.'}
                </p>
              )}
              {notice && status !== 'offline' && <p className="board-notice" role="status" data-testid="board-notice">{notice}</p>}
              {panel === 'history' && !readOnly && <HistoryPanel key={board.id} boardId={board.id} onClose={() => setPanel(null)} />}
              {panel === 'ai' && !readOnly && user && (
                <AiPanel key={board.id} boardId={board.id} me={user.id} board={live} canvas={canvas} selected={selected} onComments={() => { canvas?.clearSelection(); setPanel('comments'); }} onClose={() => setPanel(null)} />
              )}
              {panel === 'comments' && user && (
                <CommentsPanel boardId={board.id} role={role} me={{ id: user.id, name: user.name }} board={live} canvas={canvas} selected={selected} store={store} target={target} onClose={() => setPanel(null)} />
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
