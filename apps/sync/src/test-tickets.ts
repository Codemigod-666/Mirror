// Test helper: opens live connections the way a browser does, with a one-time ticket.
import type { WebsocketProvider } from 'y-websocket';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// How a browser should use the provider: a fresh ticket before every connect and reconnect.
// y-websocket would reuse the old address (and its used ticket), so it is stopped and reconnected here.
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
