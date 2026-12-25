// This user's own edits that the server may not have yet. They are kept in localStorage, so closing or
// reloading the tab while offline does not lose them; the next visit applies them to the board again.
// Applying an edit twice is harmless in Yjs, so an edit is kept a little too long rather than too short.
import * as Y from 'yjs';

// A dead connection is noticed after at most 30 s (y-websocket's timeout), so an edit older than this
// on a working connection has arrived.
const SURE_MS = 45_000;
const WRITE_MS = 300;

const prefixOf = (userId: string, boardId: string) => `mirro_pending:${userId}:${boardId}:`;
const toText = (u: Uint8Array) => {
  let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return btoa(s);
};
const fromText = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export class PendingEdits {
  private list: { at: number; offline: boolean; update: Uint8Array }[] = [];
  private online = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly prefix: string;
  private readonly key: string;

  constructor(userId: string, boardId: string) {
    this.prefix = prefixOf(userId, boardId);
    this.key = this.prefix + Math.random().toString(36).slice(2); // one per tab
    window.addEventListener('pagehide', this.write);
  }

  add(update: Uint8Array) {
    this.trim();
    this.list.push({ at: Date.now(), offline: !this.online, update });
    // online, writing on leaving the page is enough; offline, also survive a crash
    if (!this.online) this.timer ??= setTimeout(this.write, WRITE_MS);
  }

  setOnline(online: boolean) {
    this.online = online;
    // counted from the reconnect: that is when these edits were sent
    if (online) for (const p of this.list) p.at = Date.now();
    else this.write();
  }

  // made without a connection, and not long enough ago to be sure that the server took them
  get madeOffline() {
    this.trim();
    return this.list.some((p) => p.offline);
  }

  private trim() {
    if (!this.online) return;
    const old = Date.now() - SURE_MS;
    if (this.list.length && this.list[0].at < old) this.list = this.list.filter((p) => p.at >= old);
  }

  private write = () => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.trim();
    try {
      if (this.list.length) localStorage.setItem(this.key, toText(Y.mergeUpdates(this.list.map((p) => p.update))));
      else localStorage.removeItem(this.key);
    } catch {
      // storage full or blocked: the edits are still in this tab and are sent on reconnect
    }
  };

  // edits left behind by earlier visits; removes them from storage
  takeStored(): Uint8Array[] {
    const found: Uint8Array[] = [];
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(this.prefix) || k === this.key) continue;
      try {
        found.push(fromText(localStorage.getItem(k)!));
      } catch {
        // damaged: nothing to save
      }
      localStorage.removeItem(k);
    }
    return found;
  }

  discard() {
    this.list = [];
    this.write();
  }

  close() {
    this.write();
    window.removeEventListener('pagehide', this.write);
  }
}
