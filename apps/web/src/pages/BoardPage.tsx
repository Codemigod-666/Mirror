import { Link, useParams } from 'react-router-dom';
import { useState } from 'react';
import { api, type BoardItem } from '../api';
import { useLoad } from '../hooks';
import { Shell } from './Shell';
import { ShareDialog } from './ShareDialog';

// The canvas arrives in task 06; this page is where it will live.
export function BoardPage() {
  const { boardId } = useParams();
  const { data, error, loading, reload } = useLoad(() => api<{ board: BoardItem & { workspace_id: string } }>('GET', `/api/boards/${boardId}`), [boardId]);
  const [sharing, setSharing] = useState(false);
  const board = data?.board;

  return (
    <Shell>
      <main className="page">
        {loading && <p className="muted">Loading board…</p>}
        {error && (
          <div className="stack">
            <p role="alert" className="error">{error === 'Board not found' ? 'This board does not exist or you do not have access.' : error}</p>
            <Link to="/">Back to my boards</Link>
          </div>
        )}
        {board && (
          <>
            <div className="row">
              <Link to={`/w/${board.workspace_id}`}>← Workspace</Link>
              <h1 className="grow">{board.title}</h1>
              <span className="badge" data-testid="board-role">{board.role}</span>
              {board.role === 'owner' && <button onClick={() => setSharing(true)}>Share</button>}
            </div>
            <div className="card empty-canvas">
              <p>The canvas will appear here.</p>
              <p className="muted">
                {board.role === 'viewer' ? 'You can look at this board but not change it.'
                  : board.role === 'commenter' ? 'You can look at this board and comment.'
                  : 'You can edit this board.'}
              </p>
            </div>
            {sharing && board.role === 'owner' && <ShareDialog boardId={board.id} onClose={() => setSharing(false)} onAccessChanged={reload} />}
          </>
        )}
      </main>
    </Shell>
  );
}
