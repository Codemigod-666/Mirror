import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { ConnectionStatus, SyncedBoard } from '../canvas/board';
import { applyEvent, type Comment, type CommentEvent } from './model';
import { NOTIFICATIONS_CHANGED } from './NotificationBell';

// The comments of one board: loaded from the API, then kept current by the board's live connection.
export function useComments(boardId: string | undefined, board: SyncedBoard | null, status: ConnectionStatus, userId?: string) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // events that arrive while the list is loading would be lost when the (older) list replaces the state
  const during = useRef<CommentEvent[] | null>(null);

  const apply = useCallback((ev: CommentEvent) => {
    during.current?.push(ev);
    setComments((list) => applyEvent(list, ev));
  }, []);

  useEffect(() => {
    setComments([]);
    setLoaded(false);
  }, [boardId]);

  // again after every reconnect: comments made while this tab was offline are not sent again
  const online = status === 'online';
  useEffect(() => {
    if (!boardId || !online) return;
    let live = true;
    const events: CommentEvent[] = [];
    during.current = events;
    api<{ comments: Comment[] }>('GET', `/api/boards/${boardId}/comments`)
      .then((r) => {
        if (!live) return;
        setComments(events.reduce(applyEvent, r.comments));
        setLoaded(true);
        setError(null);
      })
      .catch((e) => live && setError(e.message))
      .finally(() => {
        if (during.current === events) during.current = null;
      });
    return () => {
      live = false;
    };
  }, [boardId, online, tick]);

  useEffect(
    () =>
      board?.onComment((ev) => {
        apply(ev);
        // the bell reads its count again now, instead of at its next regular check
        if (ev.type === 'comment.deleted' || ev.comment.mentions.some((m) => m.userId === userId)) window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
      }),
    [board, userId, apply],
  );

  const add = useCallback(
    async (input: { objectId?: string; parentId?: string; body: string; mentions: string[] }) => {
      const { comment } = await api<{ comment: Comment }>('POST', `/api/boards/${boardId}/comments`, input);
      apply({ type: 'comment.created', comment });
      return comment;
    },
    [boardId, apply],
  );
  const remove = useCallback(
    async (commentId: string) => {
      await api('DELETE', `/api/boards/${boardId}/comments/${commentId}`);
      apply({ type: 'comment.deleted', boardId: boardId!, commentId });
    },
    [boardId, apply],
  );

  return { comments, loaded, error, reload: () => setTick((t) => t + 1), add, remove };
}
