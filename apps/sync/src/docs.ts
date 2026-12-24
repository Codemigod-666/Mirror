import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import { pool } from './config.js';
import { compact, historyConfig, loadState, type CompactOptions } from './history.js';
import { LINK_AWARENESS, LINK_HELLO, LINK_UPDATE, newSenderId, type LinkMessage, type LinkedBoard, type RedisLink } from './link.js';

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;

// Origin of changes that came from another sync server (through Redis, or read back from Postgres).
// They are already saved by the server that received them, so they are shown here but never saved again.
export const REMOTE = Symbol('remote');

export interface Peer {
  // set when the peer is a known user, so stored updates record their author
  userId?: string;
  // awareness (cursor) ids this connection owns
  controlled?: Set<number>;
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
// With a Redis link (task 22) other sync servers may hold a copy of the same board; see link.ts.
export class BoardDoc implements LinkedBoard {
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

  // --- the Redis link ---
  readonly sender = newSenderId();
  private pubSeq = 0;
  // the last message number seen from each other copy of this board; a gap means a lost message
  private seen = new Map<string, number>();
  // the stored rows this copy already contains, so a catch-up reads only what is new
  known = new Set<string>();
  snapshotId: string | null = null;
  private catching: Promise<void> | null = null;
  private catchingNext: Promise<void> | null = null;

  constructor(readonly id: string, private onFailure: (id: string) => void, private link: RedisLink | null = null) {
    // the server itself is not a collaborator
    this.awareness.setLocalState(null);
  }

  attach() {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== REMOTE) this.persist(update, authorOf(origin));
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      this.broadcast(encoding.toUint8Array(enc));
    });
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const changed = [...added, ...updated, ...removed];
      const data = awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed);
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, data);
      this.broadcast(encoding.toUint8Array(enc));
      if (origin !== REMOTE) this.link?.publish(this.id, { type: LINK_AWARENESS, sender: this.sender, data });
    });
  }

  broadcast(msg: Uint8Array) {
    for (const p of this.peers) p.send(msg);
  }

  // updates are appended in order; a failed write makes the document unsafe, so it is dropped and reloaded
  private persist(update: Uint8Array, userId: string | null) {
    this.writes = this.writes
      .then(async () => {
        const { rows } = await pool.query(
          'insert into board_updates (board_id, data, user_id) values ($1, $2, $3) returning id::text',
          [this.id, Buffer.from(update), userId],
        );
        const rowId = rows[0].id as string;
        // only a linked copy needs it (catch-up); without a link this set would only grow
        if (this.link) this.known.add(rowId);
        // published only once it is saved, so Redis never holds the only copy of an edit
        this.link?.publish(this.id, { type: LINK_UPDATE, sender: this.sender, seq: ++this.pubSeq, rowId, data: update });
        this.sinceCompact++;
        this.maybeCompact();
      })
      .catch((err) => {
        this.failed = err;
        console.error('persist failed for board', this.id, err);
        this.onFailure(this.id);
      });
  }

  onLinkMessage(msg: LinkMessage) {
    if (this.dead) return;
    if (msg.type === LINK_UPDATE) {
      const last = this.seen.get(msg.sender);
      this.seen.set(msg.sender, msg.seq);
      // the first message from a copy cannot show a gap; the catch-up after joining covers what came before
      let lost = last !== undefined && msg.seq !== last + 1;
      if (!this.known.has(msg.rowId)) {
        Y.applyUpdate(this.doc, msg.data, REMOTE);
        this.known.add(msg.rowId);
        // an update whose earlier changes never arrived waits in Yjs until they do
        const store = this.doc.store;
        if (store.pendingStructs !== null || store.pendingDs !== null) lost = true;
      }
      if (lost) this.catchUp().catch(() => {});
    } else if (msg.type === LINK_AWARENESS) {
      try {
        awarenessProtocol.applyAwarenessUpdate(this.awareness, msg.data, REMOTE);
      } catch {
        /* ignore a broken cursor message */
      }
    } else if (msg.type === LINK_HELLO) {
      this.sendLocalCursors();
    }
  }

  onLinkRestored() {
    if (this.dead) return;
    this.catchUp().catch(() => {});
    this.hello();
  }

  // ask the other servers for the cursors of their connections on this board
  hello() {
    this.link?.publish(this.id, { type: LINK_HELLO, sender: this.sender });
  }

  private sendLocalCursors() {
    const ids = [...this.peers].flatMap((p) => [...(p.controlled ?? [])]).filter((id) => this.awareness.getStates().has(id));
    if (ids.length === 0) return;
    const data = awarenessProtocol.encodeAwarenessUpdate(this.awareness, ids);
    this.link?.publish(this.id, { type: LINK_AWARENESS, sender: this.sender, data });
  }

  // Read from Postgres what other servers saved and this copy does not have yet. Postgres is the truth,
  // so this repairs anything Redis lost. Calls that arrive while one runs wait for one more full run,
  // so a caller always sees everything committed before it asked.
  catchUp(): Promise<void> {
    if (!this.catching) {
      const run = this.readNew().finally(() => {
        if (this.catching === run) this.catching = null;
      });
      this.catching = run;
      return run;
    }
    if (!this.catchingNext) {
      const next = this.catching
        .catch(() => {})
        .then(() => {
          if (this.catchingNext === next) this.catchingNext = null;
          return this.catchUp();
        });
      this.catchingNext = next;
    }
    return this.catchingNext;
  }

  private async readNew() {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { rows } = await pool.query(
        `select (select max(id) from board_snapshots where board_id = $1)::text as snap,
                array(select id::text from board_updates where board_id = $1 order by board_updates.id) as ids`,
        [this.id],
      );
      if (this.dead) return;
      const snap = rows[0].snap as string | null;
      const ids = rows[0].ids as string[];
      const newSnap = snap !== null && snap !== this.snapshotId;
      const missing = ids.filter((id) => !this.known.has(id));
      if (!newSnap && missing.length === 0) return;
      const snapData = newSnap
        ? ((await pool.query('select data from board_snapshots where id = $1', [snap])).rows[0]?.data as Uint8Array | undefined)
        : undefined;
      const got =
        missing.length > 0
          ? (await pool.query('select id::text, data from board_updates where id = any($1::bigint[]) order by board_updates.id', [missing])).rows
          : [];
      if (this.dead) return;
      this.doc.transact(() => {
        if (snapData) Y.applyUpdate(this.doc, snapData);
        for (const r of got) Y.applyUpdate(this.doc, r.data);
      }, REMOTE);
      if (snapData) {
        this.snapshotId = snap;
        // rows merged into the snapshot are gone from the table, so they no longer need tracking
        const stored = new Set(ids);
        for (const id of this.known) if (!stored.has(id)) this.known.delete(id);
      }
      for (const r of got) this.known.add(r.id as string);
      // every missing row was read: done. Otherwise a compaction merged some of them meanwhile; read again.
      if (got.length === missing.length && (!newSnap || snapData)) return;
    }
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
  private loaded = new Set<BoardDoc>();
  private catchUpTimer: NodeJS.Timeout | null = null;

  // With a link, every open board also reads what other servers saved now and then, because Redis can lose
  // messages, including the last one, which no later message would reveal as missing.
  constructor(readonly link: RedisLink | null = null, catchUpMs = 2000) {
    if (!link) return;
    this.catchUpTimer = setInterval(() => {
      for (const bd of this.loaded) bd.catchUp().catch(() => {});
    }, catchUpMs);
    this.catchUpTimer.unref();
  }

  // The caller holds the document until it calls release(). A document that is in use is never dropped.
  // With a link, the copy first reads what other servers saved, so an answer is never older than
  // an edit another server has already confirmed.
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
      if (this.link) {
        try {
          await bd.catchUp();
        } catch (err) {
          this.release(bd);
          throw err;
        }
      }
      return bd;
    }
  }

  private async load(boardId: string) {
    await this.pending.get(boardId);
    const bd = new BoardDoc(boardId, (id) => void this.drop(id), this.link);
    const { snapshot, snapshotId, updates, updateIds } = await loadState(boardId);
    bd.doc.transact(() => {
      if (snapshot) Y.applyUpdate(bd.doc, snapshot);
      for (const u of updates) Y.applyUpdate(bd.doc, u);
    }, 'load');
    bd.snapshotId = snapshotId;
    if (this.link) bd.known = new Set(updateIds);
    bd.sinceCompact = updates.length;
    bd.attach();
    if (this.link) {
      // anything saved between the load and the subscription is read by the catch-up in get()
      this.link.join(bd);
      this.loaded.add(bd);
      bd.hello();
    }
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
    this.loaded.delete(bd);
    this.link?.leave(bd);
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
    if (this.catchUpTimer) clearInterval(this.catchUpTimer);
    for (const id of [...this.docs.keys()]) await this.drop(id);
    await Promise.all(this.pending.values());
  }
}