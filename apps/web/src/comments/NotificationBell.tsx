import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { BellIcon } from '../icons';
import { Avatar, ErrorNotice, Skeleton } from '../ui';
import { timeAgo, type Notification } from './model';

// Fired by an open board when a live comment mentions this user, so the bell does not wait for its next check.
export const NOTIFICATIONS_CHANGED = 'mirro:notifications';
const CHECK_MS = 10_000;

export function NotificationBell() {
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (withList: boolean) => {
    try {
      if (withList) {
        const r = await api<{ notifications: Notification[]; unread: number }>('GET', '/api/notifications?limit=30');
        setItems(r.notifications);
        setUnread(r.unread);
      } else setUnread((await api<{ unread: number }>('GET', '/api/notifications/unread-count')).unread);
      setError(null);
    } catch (e) {
      // a failed background check is not worth a message; the next one tries again
      if (withList) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void refresh(open);
    };
    void refresh(open);
    const t = setInterval(check, CHECK_MS);
    const now = () => void refresh(open);
    window.addEventListener(NOTIFICATIONS_CHANGED, now);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(t);
      window.removeEventListener(NOTIFICATIONS_CHANGED, now);
      document.removeEventListener('visibilitychange', check);
    };
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    // capture: the canvas stops pointer events from bubbling
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const openItem = (n: Notification) => {
    setOpen(false);
    if (!n.read) {
      setUnread((u) => Math.max(0, u - 1));
      api('POST', `/api/notifications/${n.id}/read`).catch(() => {}).finally(() => void refresh(false));
    }
    navigate(`/b/${n.boardId}?comment=${n.commentId}`);
  };
  const readAll = async () => {
    try {
      await api('POST', '/api/notifications/read-all');
    } catch (e) {
      return setError((e as Error).message);
    }
    void refresh(true);
  };

  const label = unread ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <div className="bell" ref={box}>
      <button ref={button} className="ghost bell-button" aria-label={label} title="Notifications" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)}>
        <BellIcon />
        {unread > 0 && <span className="bell-count" data-testid="unread-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      <span className="visually-hidden" role="status">{unread ? `${unread} unread notifications` : ''}</span>
      {open && (
        <section className="bell-panel" aria-label="Notifications">
          <header>
            <h2 className="grow">Notifications</h2>
            {unread > 0 && <button className="sm ghost" onClick={readAll}>Mark all as read</button>}
          </header>
          {error && <ErrorNotice message={error} onRetry={() => void refresh(true)} />}
          {!items && !error && <Skeleton label="Loading notifications" rows={3} />}
          {items?.length === 0 && <p className="muted small">No notifications yet. When someone mentions you in a comment, it shows up here.</p>}
          {!!items?.length && (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button className="bell-item" data-unread={!n.read} data-testid="notification" onClick={() => openItem(n)}>
                    <Avatar name={n.author.name} id={n.author.id} />
                    <span>
                      <span><strong>{n.author.name}</strong> mentioned you on <strong>{n.boardTitle}</strong></span>
                      <span className="excerpt">{n.excerpt}</span>
                      <span className="muted small">{timeAgo(n.createdAt)}{!n.read && <span className="visually-hidden">, unread</span>}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
