import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import { pool } from './config.js';
import { compact, historyConfig, loadState, type CompactOptions } from './history.js';

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;

export interface Peer {
  // set when the peer is a known user, so stored updates record their author
  userId?: string;
  send(data: Uint8Array): void;
  close?(): void;
}

const IDLE_EVICT_MS = 30_000;

// an edit made by a connection or a restore carries the user's id as its origin
function authorOf(origin: unknown): string | null {
  const id = origin && typeof origin === 'object' ? (origin as { userId?: unknown }).userId : undefined;
  return typeof id === 'string' ? id : null;
}

// One shared Yjs document per board. The document is the single source of truth:
// the browsers (WebSocket) and the test-hook REST calls both change it.
export class BoardDoc {
  doc = new Y.Doc();
  awareness = new awarenessProtocol.Awareness(this.doc);
  peers = new Set<Peer>();
  private writes: Promise<void> = Promise.resolve();
  private failed: unknown = null;
  refs = 0;
  dead = false;
  // stored updates that are not in a snapshot yet, as far as this server knows
  sinceCompact = 0;
  restoring = 0;
  private lastCompact = Date.now();
  private compacting: Promise<void> | null = null;
  private evictTimer: NodeJS.Timeout | null = null;

  constructor(readonly id: string, private onFailure: (id: string) => void) {
    // the server itself is not a collaborator
    this.awareness.setLocalState(null);
  }

  attach() {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      this.persist(update, authorOf(origin));
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      this.broadcast(encoding.toUint8Array(enc));
    });
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed]));
      this.broadcast(encoding.toUint8Array(enc));
    });
  }

  broadcast(msg: Uint8Array) {
    for (const p of this.peers) p.send(msg);
  }

  // updates are appended in order; a failed write makes the document unsafe, so it is dropped and reloaded
  private persist(update: Uint8Array, userId: string | null) {
    this.writes = this.writes
      .then(async () => {
        await pool.query('insert into board_updates (board_id, data, user_id) values ($1, $2, $3)', [this.id, Buffer.from(update), userId]);
        this.sinceCompact++;
        this.maybeCompact();
      })
      .catch((err) => {
        this.failed = err;
        console.error('persist failed for board', this.id, err);
        this.onFailure(this.id);
      });
  }

  // resolves once everything changed so far is in the database
  async flush() {
    await this.writes;
    if (this.failed) throw new Error('could not save the board');
  }

  // compaction runs beside the edits and never blocks them; it only reads what is already stored
  maybeCompact() {
    if (this.compacting || this.restoring > 0 || this.dead || this.sinceCompact === 0) return;
    const due = this.sinceCompact >= historyConfig.compactEvery || Date.now() - this.lastCompact >= historyConfig.compactIntervalMs;
    if (due) this.compactNow().catch((err) => console.error('compaction failed for board', this.id, err));
  }

  // one compaction at a time per document; resolves to the new snapshot, or null when nothing was new
  compactNow(opts: CompactOptions = {}) {
    const run = (this.compacting ?? Promise.resolve()).then(async () => {
      const n = this.sinceCompact;
      const r = await compact(this.id, opts);
      this.sinceCompact = Math.max(0, this.sinceCompact - n);
      this.lastCompact = Date.now();
      return r;
    });
    const tail = run.then(() => {}, () => {});
    this.compacting = tail;
    void tail.then(() => {
      if (this.compacting === tail) this.compacting = null;
    });
    return run;
  }

  scheduleEvict(onEvict: () => void) {
    if (this.evictTimer) clearTimeout(this.evictTimer);
    this.evictTimer = setTimeout(() => {
      if (this.peers.size === 0) onEvict();
    }, IDLE_EVICT_MS);
    this.evictTimer.unref();
  }

  destroy() {
    this.dead = true;
    if (this.evictTimer) clearTimeout(this.evictTimer);
    this.awareness.destroy();
    this.doc.destroy();
  }
}

export class DocManager {
  private docs = new Map<string, Promise<BoardDoc>>();
  // a dropped board is saved before anyone can load it again
  private pending = new Map<string, Promise<void>>();

  // The caller holds the document until it calls release(). A document that is in use is never dropped.
  async get(boardId: string): Promise<BoardDoc> {
    for (;;) {
      let p = this.docs.get(boardId);
      if (!p) {
        p = this.load(boardId);
        this.docs.set(boardId, p);
        p.catch(() => {
          if (this.docs.get(boardId) === p) this.docs.delete(boardId);
        });
      }
      const bd = await p;
      if (bd.dead || this.docs.get(boardId) !== p) continue;
      bd.refs++;
      return bd;
    }
  }

  private async load(boardId: string) {
    await this.pending.get(boardId);
    const bd = new BoardDoc(boardId, (id) => void this.drop(id));
    const { snapshot, updates } = await loadState(boardId);
    bd.doc.transact(() => {
      if (snapshot) Y.applyUpdate(bd.doc, snapshot);
      for (const u of updates) Y.applyUpdate(bd.doc, u);
    }, 'load');
    bd.sinceCompact = updates.length;
    bd.attach();
    bd.maybeCompact();
    return bd;
  }

  // Forget a board. It leaves the map at once, so nobody can join it while it is closing;
  // a later load waits for the last save. Connected clients are closed and reconnect to a fresh copy.
  async drop(boardId: string) {
    const p = this.docs.get(boardId);
    if (!p) return;
    this.docs.delete(boardId);
    const bd = await p.catch(() => null);
    if (!bd) return;
    bd.dead = true;
    for (const peer of [...bd.peers]) peer.close?.();
    // a board that goes idle is compacted, so the next open reads one snapshot
    const done = bd
      .flush()
      .then(() => (bd.sinceCompact > 0 ? bd.compactNow() : null))
      .catch(() => {})
      .then(() => bd.destroy());
    this.pending.set(boardId, done);
    await done;
    if (this.pending.get(boardId) === done) this.pending.delete(boardId);
  }

  release(bd: BoardDoc) {
    bd.refs = Math.max(0, bd.refs - 1);
    if (bd.dead) return;
    bd.scheduleEvict(() => {
      if (bd.refs === 0 && bd.peers.size === 0) void this.drop(bd.id);
    });
  }

  async closeAll() {
    for (const id of [...this.docs.keys()]) await this.drop(id);
    await Promise.all(this.pending.values());
  }
}