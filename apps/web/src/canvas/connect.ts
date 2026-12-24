// Opens the live board for the logged-in user: one-time tickets from the sync server, never the login
// token in the address (docs/specs/17-sync-ticket.md).
import { getToken } from '../api';
import { SyncedBoard, TicketError } from './board';

export function syncUrl() {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/sync`;
}

export async function fetchTicket(boardId: string): Promise<string> {
  const token = getToken();
  if (!token) throw new TicketError(401);
  const res = await fetch(`/sync/${encodeURIComponent(boardId)}/ticket`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new TicketError(res.status);
  const body = (await res.json()) as { ticket?: unknown };
  if (typeof body.ticket !== 'string') throw new TicketError(500);
  return body.ticket;
}

export function openBoard(boardId: string, user: { id: string; name: string }) {
  return new SyncedBoard({ syncUrl: syncUrl(), boardId, user, getTicket: () => fetchTicket(boardId) });
}
