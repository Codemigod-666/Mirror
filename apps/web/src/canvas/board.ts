// One open board in the browser: the Yjs document, the live connection to apps/sync and
// "my changes only" undo.
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import * as decoding from 'lib0/decoding';
import type { CommentEvent } from '../comments/model';
import { PendingEdits } from './pending';
import { isDefault } from './defaults';
import { BoardObject, objectsOf, putObject, readAll, readObject } from './doc';

// Origin of transactions made by the canvas library on this tab. The binding skips exactly these when
// copying Yjs changes back into the library; that is what prevents echo loops.
export const LOCAL = { origin: 'canvas' };
// This user's work too (undo takes it back), but written to the document first: the canvas still has to draw it.
export const ADDED = { origin: 'added' };

// connecting: no live connection yet (or reconnecting); online: synced with the server;
// offline: lost, retrying; denied: the server says this user has no access, no retry
export type ConnectionStatus = 'connecting' | 'online' | 'offline' | 'denied';

// the sync server's message type for live comments (docs/specs/20-comments.md); Yjs itself uses 0 to 3
const MSG_COMMENT = 100;

export class TicketError extends Error {
  constructor(public status: number) {
    super(`ticket request failed (${status})`);
  }
}

export type BoardOptions = {
  syncUrl: string; // e.g. ws://host/sync (the provider appends /<boardId>)
  boardId: string;
  // a fresh one-time ticket for every connect and reconnect (docs/specs/17-sync-ticket.md)
  getTicket: () => Promise<string>;
  user: { id: string; name: string; color?: string };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number) => Math.min(100 * 2 ** attempt, 5000);

// applies updates; true when they held something the document did not have
function applyNew(doc: Y.Doc, updates: Uint8Array[]): boolean {
  let changed = false;
  const onUpdate = () => (changed = true);
  doc.on('update', onUpdate);
  for (const u of updates) Y.applyUpdate(doc, u, 'pending');
  doc.off('update', onUpdate);
  return changed;
}

export class SyncedBoard {
  readonly doc = new Y.Doc();
  readonly objects = objectsOf(this.doc);
  readonly provider: WebsocketProvider;
  readonly undoManager: Y.UndoManager;
  readonly pending: PendingEdits;
  status: ConnectionStatus = 'connecting';
  private statusListeners = new Set<(s: ConnectionStatus) => void>();
  private commentListeners = new Set<(e: CommentEvent) => void>();
  private stopped = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly opts: BoardOptions) {
    // connect: false because y-websocket would reuse its address, and with it the spent ticket
    this.provider = new WebsocketProvider(opts.syncUrl, opts.boardId, this.doc, { connect: false });
    this.provider.awareness.setLocalStateField('user', opts.user);
    this.undoManager = new Y.UndoManager(this.objects, { trackedOrigins: new Set([LOCAL, ADDED]), captureTimeout: Number.MAX_SAFE_INTEGER });
    this.pending = new PendingEdits(opts.user.id, opts.boardId);
    // everything that did not come from the server is this user's work
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== this.provider) this.pending.add(update);
    });
    window.addEventListener('offline', this.networkGone);
    this.provider.messageHandlers[MSG_COMMENT] = (_encoder, decoder) => {
      const event = JSON.parse(decoding.readVarString(decoder)) as CommentEvent;
      for (const fn of this.commentListeners) fn(event);
    };
    this.provider.on('sync', (synced: boolean) => {
      if (!synced) return;
      this.attempt = 0;
      this.setStatus('online');
    });
    this.provider.on('connection-close', (event) => {
      if (this.stopped || !this.provider.shouldConnect) return;
      // the server closes with 44xx when access is gone (for example 4403, access removed)
      if (event && event.code >= 4400 && event.code < 4500) {
        this.provider.disconnect();
        return this.setStatus('denied');
      }
      this.retry();
    });
    void this.open();
  }

  private retry() {
    this.setStatus('offline');
    this.provider.disconnect();
    this.timer = setTimeout(() => void this.open(), backoff(this.attempt++));
  }

  // the browser knows at once that the network is gone; the connection itself would need up to 30 s
  private networkGone = () => {
    if (this.status === 'online') this.retry();
  };

  // Edits from an earlier visit that never reached the server. Call it when the board is synced and
  // the user may edit; returns whether they changed anything.
  restorePending(): boolean {
    return applyNew(this.doc, this.pending.takeStored());
  }

  // The same moment for a user who may no longer edit: gives the edits up, and returns whether this
  // tab shows, or the earlier visit made, something the server does not have.
  dropPending(): boolean {
    const stored = this.pending.takeStored();
    const lost = this.pending.madeOffline;
    this.pending.discard();
    if (!stored.length) return lost;
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(this.doc));
    return applyNew(copy, stored) || lost;
  }

  private async open() {
    this.timer = null;
    while (!this.stopped) {
      try {
        const ticket = await this.opts.getTicket();
        if (this.stopped) return;
        this.provider.params = { ticket };
        this.provider.connect();
        return;
      } catch (e) {
        // not a member any more (404), or logged out (401): retrying will not help
        if (e instanceof TicketError && (e.status === 401 || e.status === 403 || e.status === 404)) return this.setStatus('denied');
        if (this.status !== 'connecting') this.setStatus('offline');
        await sleep(backoff(this.attempt++));
      }
    }
  }

  private setStatus(s: ConnectionStatus) {
    if (this.status === s) return;
    this.status = s;
    this.pending.setOnline(s === 'online');
    for (const fn of this.statusListeners) fn(s);
  }

  onStatus(fn: (s: ConnectionStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  onComment(fn: (e: CommentEvent) => void): () => void {
    this.commentListeners.add(fn);
    return () => this.commentListeners.delete(fn);
  }

  whenSynced(): Promise<void> {
    if (this.provider.synced) return Promise.resolve();
    return new Promise((resolve) => {
      const fn = (ok: boolean) => {
        if (!ok) return;
        this.provider.off('sync', fn);
        resolve();
      };
      this.provider.on('sync', fn);
    });
  }

  get(id: string) {
    return readObject(this.doc, id);
  }

  all() {
    return readAll(this.doc);
  }

  // One undo step is one gesture: everything between pressing and releasing the mouse, one key, or
  // typing without a pause.
  private pointerDown = false;
  private lastWrite = 0;
  beginStep(pointer: boolean) {
    if (!pointer && this.pointerDown) return; // Shift or Escape during a drag
    this.pointerDown = pointer;
    this.undoManager.stopCapturing();
  }
  endPointer() {
    this.pointerDown = false;
    this.lastWrite = Date.now(); // the last piece of the drag may still be on its way
  }

  // every change the user made in the canvas library goes through here
  writeFromLibrary(upserts: BoardObject[], removed: string[]) {
    const now = Date.now();
    if (!this.pointerDown && now - this.lastWrite > 700) this.undoManager.stopCapturing();
    this.lastWrite = now;
    this.doc.transact(() => {
      for (const o of upserts) putObject(this.doc, o, isDefault);
      for (const id of removed) this.objects.delete(id);
    }, LOCAL);
  }

  // many objects at once, as one undo step
  add(objects: BoardObject[]) {
    this.undoManager.stopCapturing();
    this.doc.transact(() => {
      for (const o of objects) putObject(this.doc, o, isDefault);
    }, ADDED);
    this.undoManager.stopCapturing();
  }

  // ids changed by anything except this tab's library: other people, the test hooks, AI, undo
  onExternalChange(cb: (ids: Set<string>) => void): () => void {
    const fn = (events: Y.YEvent<Y.AbstractType<unknown>>[], tx: Y.Transaction) => {
      if (tx.origin === LOCAL) return;
      const ids = new Set<string>();
      for (const e of events) {
        if (e.target === this.objects) for (const k of e.keys.keys()) ids.add(k);
        else if (typeof e.path[0] === 'string') ids.add(e.path[0]);
      }
      if (ids.size) cb(ids);
    };
    this.objects.observeDeep(fn);
    return () => this.objects.unobserveDeep(fn);
  }

  undo() {
    this.undoManager.undo();
  }

  redo() {
    this.undoManager.redo();
  }

  destroy() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    window.removeEventListener('offline', this.networkGone);
    this.pending.close();
    this.statusListeners.clear();
    this.commentListeners.clear();
    this.undoManager.destroy();
    this.provider.destroy();
    this.doc.destroy();
  }
}
