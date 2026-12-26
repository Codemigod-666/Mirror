import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type Member, type Role } from '../api';
import type { CanvasHandle } from '../canvas/handle';
import type { SyncedBoard } from '../canvas/board';
import { AiIcon, CloseIcon } from '../icons';
import { Avatar, ErrorNotice, Skeleton } from '../ui';
import { Composer } from './Composer';
import { splitMentions, threadsOf, timeAgo, type Comment, type Person, type Thread } from './model';
import type { useComments } from './useComments';

const TYPE_NAMES: Record<string, string> = { sticky: 'Sticky note', rect: 'Rectangle', ellipse: 'Ellipse', text: 'Text', connector: 'Connector', frame: 'Frame' };

// "Sticky note: Buy milk", or null when the object is not on the board any more
function objectLabel(board: SyncedBoard | null, id: string): string | null {
  const o = board?.get(id);
  if (!o) return null;
  const text = o.text.trim().replace(/\s+/g, ' ');
  return `${TYPE_NAMES[o.type] ?? 'Object'}${text ? `: ${text.length > 40 ? `${text.slice(0, 40)}…` : text}` : ''}`;
}

const nameOf = (c: Comment) => (c.ai ? 'AI review' : c.author.name);

// renders again (at most 5 times a second) when objects change, so labels follow edits and deletes
function useObjectChanges(board: SyncedBoard | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!board) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = () => {
      timer ??= setTimeout(() => {
        timer = null;
        setTick((t) => t + 1);
      }, 200);
    };
    board.objects.observeDeep(changed);
    return () => {
      if (timer) clearTimeout(timer);
      board.objects.unobserveDeep(changed);
    };
  }, [board]);
}

type Props = {
  boardId: string;
  role: Role | null;
  me: Person;
  board: SyncedBoard | null;
  canvas: CanvasHandle | null;
  selected: string[];
  store: ReturnType<typeof useComments>;
  // a comment to show, from a notification; `key` changes on every click so the same one can be opened twice
  target: { id: string; key: number } | null;
  onClose: () => void;
};

export function CommentsPanel({ boardId, role, me, board, canvas, selected, store, target, onClose }: Props) {
  const { comments, loaded, error, reload, add, remove } = store;
  const [members, setMembers] = useState<Person[]>([]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useObjectChanges(board);

  const canComment = role === 'owner' || role === 'editor' || role === 'commenter';
  const loadMembers = useCallback(() => {
    api<{ members: Member[] }>('GET', `/api/boards/${boardId}/members`)
      .then((r) => setMembers(r.members.map((m) => ({ id: m.userId, name: m.name })).filter((p) => p.id !== me.id)))
      .catch(() => {}); // comments still work without the @ list; opening it tries again
  }, [boardId, me.id]);
  useEffect(() => {
    if (canComment) loadMembers();
  }, [canComment, loadMembers]);

  const one = selected.length === 1 ? selected[0] : null;
  const threads = useMemo(() => threadsOf(comments), [comments]);
  const shown = one ? threads.filter((t) => t.root.objectId === one) : threads;

  // open the comment a notification points to: select its object, scroll to it, mark it for a moment
  const done = useRef<number | null>(null);
  useEffect(() => {
    if (!target || !loaded || done.current === target.key) return;
    const c = comments.find((x) => x.id === target.id);
    setMissing(!c);
    if (!c) {
      done.current = target.key;
      return;
    }
    if (!canvas) return; // runs again when the canvas is ready
    done.current = target.key;
    // a deleted object cannot be selected: show the whole list then
    if (c.objectId) void canvas.show(c.objectId);
    setHighlight(c.id);
  }, [target, loaded, comments, canvas]);
  useEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(null), 4000);
    return () => clearTimeout(t);
  }, [highlight]);
  // also when the list changes because the object was just selected
  useEffect(() => {
    if (highlight) list.current?.querySelector(`[data-comment="${highlight}"]`)?.scrollIntoView({ block: 'center' });
  }, [highlight, one]);

  const del = async (c: Comment) => {
    if (!window.confirm('Delete this comment?')) return;
    setActionError(null);
    try {
      await remove(c.id);
    } catch (e) {
      setActionError((e as Error).message);
    }
  };

  const item = (c: Comment, t: Thread) => (
    <article key={c.id} className="comment" data-comment={c.id} data-highlight={highlight === c.id} data-testid="comment">
      {c.ai ? <span className="avatar" aria-hidden="true"><AiIcon /></span> : <Avatar name={c.deleted ? '' : c.author.name} id={c.author.id} />}
      <div className="comment-main">
        <div className="comment-meta">
          <strong>{nameOf(c)}</strong>
          {c.ai && <span className="ai-badge" title={`${c.author.name} asked for this review`}>AI</span>}
          <time dateTime={c.createdAt} title={new Date(c.createdAt).toLocaleString()}>{timeAgo(c.createdAt)}</time>
        </div>
        {c.deleted ? (
          <p className="comment-text muted">This comment was deleted.</p>
        ) : (
          <p className="comment-text">
            {splitMentions(c.body, c.mentions.map((m) => m.name)).map((p, i) => (p.mention ? <span key={i} className="mention">{p.text}</span> : p.text))}
          </p>
        )}
        <div className="row comment-actions">
          {canComment && c === t.root && !c.deleted && <button className="sm ghost" onClick={() => setReplyTo(t.root.id)}>Reply</button>}
          {canComment && !c.deleted && (c.author.id === me.id || role === 'owner') && <button className="sm ghost" onClick={() => void del(c)}>Delete</button>}
        </div>
      </div>
    </article>
  );

  const label = one ? objectLabel(board, one) : null;
  return (
    <aside className="side-panel" aria-label="Comments" data-testid="comments-panel">
      <header>
        <h2 className="grow">Comments</h2>
        <button className="ghost sm" aria-label="Close comments" onClick={onClose}><CloseIcon /></button>
      </header>
      {one && (
        <div className="row panel-filter">
          <span className="grow small">On <strong>{label ?? 'this object'}</strong></span>
          <button className="sm ghost" onClick={() => canvas?.clearSelection()}>Show all</button>
        </div>
      )}
      <div className="panel-body" ref={list}>
        {missing && <p className="notice small" role="status">That comment was deleted.</p>}
        {actionError && <ErrorNotice message={actionError} />}
        {error && <ErrorNotice message={error} onRetry={reload} />}
        {!loaded && !error && <Skeleton label="Loading comments" rows={4} />}
        {loaded && shown.length === 0 && (
          <p className="muted small">
            {one ? 'No comments on this object yet.' : canComment ? 'No comments yet. Select something on the board to start.' : 'No comments yet.'}
          </p>
        )}
        {shown.map((t) => {
          const oid = t.root.objectId;
          const name = oid ? objectLabel(board, oid) : null;
          return (
            <section key={t.root.id} className="thread" aria-label={`Comment by ${nameOf(t.root)}`}>
              {!one && oid && (name
                ? <button className="sm ghost thread-object" onClick={() => void canvas?.show(oid)}>{name}</button>
                : <span className="muted small">On a deleted object</span>)}
              {item(t.root, t)}
              {(t.replies.length > 0 || replyTo === t.root.id) && (
                <div className="replies">
                  {t.replies.map((r) => item(r, t))}
                  {replyTo === t.root.id && canComment && !t.root.deleted && (
                    <Composer
                      draftKey={t.root.id}
                      label={`Reply to ${nameOf(t.root)}`}
                      submitLabel="Reply"
                      people={members}
                      onNeedPeople={loadMembers}
                      autoFocus
                      onCancel={() => setReplyTo(null)}
                      onSubmit={async (body, mentions) => {
                        await add({ parentId: t.root.id, body, mentions });
                        setReplyTo(null);
                      }}
                    />
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {canComment && (
        <footer>
          {one && label ? (
            <Composer key={one} draftKey={`${boardId}:${one}`} label="New comment" submitLabel="Comment" people={members} onNeedPeople={loadMembers} onSubmit={(body, mentions) => add({ objectId: one, body, mentions })} />
          ) : (
            <p className="muted small">{selected.length > 1 ? 'Select only one object to comment on it.' : 'Select something on the board to comment on it.'}</p>
          )}
        </footer>
      )}
    </aside>
  );
}
