// Live connections need a one-time ticket from the sync server (docs/specs/17-sync-ticket.md).
// y-websocket would reuse its old address (and the used ticket) on reconnect, so the provider is
// stopped and reconnected here with a fresh ticket every time. Same logic as apps/sync/src/test-tickets.ts.
import type { WebsocketProvider } from 'y-websocket';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function withTickets(provider: WebsocketProvider, getTicket: () => Promise<string>) {
  let attempt = 0;
  let stopped = false;
  const open = async () => {
    while (!stopped) {
      try {
        provider.params = { ticket: await getTicket() };
        if (!stopped) provider.connect();
        return;
      } catch {
        await sleep(Math.min(100 * 2 ** attempt++, 5000));
      }
    }
  };
  provider.on('connection-close', (event) => {
    // a deliberate disconnect, or the server saying access is gone (44xx): do not reconnect
    if (!provider.shouldConnect || (event && event.code >= 4400 && event.code < 4500)) return;
    provider.disconnect();
    setTimeout(() => void open(), Math.min(100 * 2 ** attempt++, 5000));
  });
  provider.on('sync', (synced) => {
    if (synced) attempt = 0;
  });
  const destroy = provider.destroy.bind(provider);
  provider.destroy = () => {
    stopped = true;
    destroy();
  };
  void open();
}

// POST <sync http base>/sync/<board>/ticket with the login token
export function ticketFetcher(syncHttpBase: string, boardId: string, token: string) {
  return async () => {
    const r = await fetch(`${syncHttpBase}/sync/${encodeURIComponent(boardId)}/ticket`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    if (!r.ok) throw new Error(`ticket ${r.status}`);
    return ((await r.json()) as { ticket: string }).ticket;
  };
}
