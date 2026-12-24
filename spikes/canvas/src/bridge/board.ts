// One open board in the browser: the Yjs document, the connection to apps/sync and "my changes only" undo.
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { BoardObject, objectsOf, putObject, readAll, readObject } from './doc';
import { AiUndoResult, undoAiRun } from './ai-runs';
import { withTickets } from './tickets';

// Origin of transactions made by the canvas library on this tab. The binding skips exactly these when
// copying Yjs changes back into the library; that is what prevents echo loops.
export const LOCAL = { origin: 'canvas' };
// Origin of "undo AI result" on this tab: tracked by the undo manager (so Ctrl+Z brings it back)
// and, unlike LOCAL, applied to the library.
export const AI_UNDO = { origin: 'ai-undo' };

export type BoardOptions = {
  syncUrl: string; // e.g. ws://host/sync (the provider appends /<boardId>)
  boardId: string;
  getTicket: () => Promise<string>; // a fresh one-time ticket for every (re)connect
  user: { id: string; name: string; color?: string };
};

export class SyncedBoard {
  readonly doc = new Y.Doc();
  readonly objects = objectsOf(this.doc);
  readonly provider: WebsocketProvider;
  readonly undoManager: Y.UndoManager;
  // Yjs updates seen on this tab by origin; used to prove there are no echo loops
  readonly counts = { local: 0, remote: 0, undo: 0, other: 0 };

  constructor(readonly opts: BoardOptions) {
    this.provider = new WebsocketProvider(opts.syncUrl, opts.boardId, this.doc, { connect: false });
    withTickets(this.provider, opts.getTicket);
    this.provider.awareness.setLocalStateField('user', opts.user);
    this.undoManager = new Y.UndoManager(this.objects, { trackedOrigins: new Set([LOCAL, AI_UNDO]) });
    this.doc.on('update', (_u: Uint8Array, origin: unknown) => {
      if (origin === LOCAL) this.counts.local++;
      else if (origin === this.provider) this.counts.remote++;
      else if (origin === this.undoManager) this.counts.undo++;
      else this.counts.other++;
    });
  }

  whenSynced(): Promise<void> {
    if (this.provider.synced) return Promise.resolve();
    return new Promise((resolve) => this.provider.once('sync', (ok: boolean) => ok && resolve()));
  }

  get(id: string) {
    return readObject(this.doc, id);
  }

  all() {
    return readAll(this.doc);
  }

  // every change the user made in the canvas library goes through here
  writeFromLibrary(upserts: BoardObject[], removed: string[]) {
    this.doc.transact(() => {
      for (const o of upserts) putObject(this.doc, o);
      for (const id of removed) this.objects.delete(id);
    }, LOCAL);
  }

  // ids changed by anything except this tab's library: other people, the test hooks, AI, undo
  onExternalChange(cb: (ids: Set<string>) => void): () => void {
    const fn = (events: Y.YEvent<Y.AbstractType<unknown>>[], tx: Y.Transaction) => {
      if (tx.origin === LOCAL) return;
      const ids = new Set<string>();
      for (const e of events) {
        if (e.target === this.objects) for (const k of e.keys.keys()) ids.add(k);
        else ids.add(e.path[0] as string);
      }
      cb(ids);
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

  undoAiRun(runId: string): AiUndoResult | null {
    return undoAiRun(this.doc, runId, this.opts.user.id, AI_UNDO);
  }

  destroy() {
    this.undoManager.destroy();
    this.provider.destroy();
    this.doc.destroy();
  }
}
