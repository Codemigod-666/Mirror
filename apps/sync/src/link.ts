import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

// Task 22: two or more sync servers linked by Redis pub/sub. Redis only carries messages between servers.
// Postgres stays the only store: every edit is saved by the server that received it, and is published
// only after it is saved. A server that misses a message notices and reads the board again from Postgres.

export const LINK_UPDATE = 1;
export const LINK_AWARENESS = 2;
// "I just opened this board, tell me who is here", answered with the cursors of local connections
export const LINK_HELLO = 3;

export type LinkMessage =
  | { type: typeof LINK_UPDATE; sender: string; seq: number; rowId: string; data: Uint8Array }
  | { type: typeof LINK_AWARENESS; sender: string; data: Uint8Array }
  | { type: typeof LINK_HELLO; sender: string };

export interface LinkedBoard {
  id: string;
  // one id per loaded copy of a board, so a server ignores its own messages
  sender: string;
  onLinkMessage(msg: LinkMessage): void;
  // the link was down; messages may be lost
  onLinkRestored(): void;
}

export const newSenderId = () => randomBytes(12).toString('base64url');

export function encodeLinkMessage(msg: LinkMessage): Buffer {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, msg.type);
  encoding.writeVarString(enc, msg.sender);
  if (msg.type === LINK_UPDATE) {
    encoding.writeVarUint(enc, msg.seq);
    encoding.writeVarString(enc, msg.rowId);
    encoding.writeVarUint8Array(enc, msg.data);
  } else if (msg.type === LINK_AWARENESS) {
    encoding.writeVarUint8Array(enc, msg.data);
  }
  return Buffer.from(encoding.toUint8Array(enc));
}

export function decodeLinkMessage(buf: Uint8Array): LinkMessage | null {
  try {
    const dec = decoding.createDecoder(buf);
    const type = decoding.readVarUint(dec);
    const sender = decoding.readVarString(dec);
    if (type === LINK_UPDATE) {
      const seq = decoding.readVarUint(dec);
      const rowId = decoding.readVarString(dec);
      return { type, sender, seq, rowId, data: decoding.readVarUint8Array(dec) };
    }
    if (type === LINK_AWARENESS) return { type, sender, data: decoding.readVarUint8Array(dec) };
    if (type === LINK_HELLO) return { type, sender };
  } catch {
    /* not one of ours */
  }
  return null;
}

const channelOf = (boardId: string) => `mirro:board:${boardId}`;
const PREFIX = 'mirro:board:';

export class RedisLink {
  private pub: Redis;
  private sub: Redis;
  private boards = new Map<string, LinkedBoard>();
  private wasDown = false;
  private closed = false;
  // counters for /sync/health and the tests
  stats = { published: 0, received: 0, publishFailed: 0 };

  constructor(url: string) {
    const opts = {
      // a quick retry, so live linking returns soon after Redis does
      retryStrategy: (times: number) => Math.min(100 * times, 2000),
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    };
    // While Redis is down, publishes fail at once instead of piling up; Postgres already has the edit.
    this.pub = new Redis(url, { ...opts, enableOfflineQueue: false });
    this.sub = new Redis(url, { ...opts, autoResubscribe: true });
    for (const c of [this.pub, this.sub]) {
      // ioredis retries by itself; without a listener an error would stop the process
      c.on('error', () => {});
    }
    this.sub.on('close', () => {
      if (!this.closed) this.wasDown = true;
    });
    this.sub.on('ready', () => {
      // A subscribe sent while Redis was down may have failed, and autoResubscribe only restores channels
      // Redis had confirmed, so subscribe to every open board again (subscribing twice is harmless).
      const channels = [...this.boards.keys()].map(channelOf);
      if (channels.length > 0) this.sub.subscribe(...channels).catch(() => {});
      if (!this.wasDown) return;
      this.wasDown = false;
      // anything published while we were away is only in Postgres now
      for (const b of this.boards.values()) b.onLinkRestored();
    });
    this.sub.on('messageBuffer', (channel: Buffer, message: Buffer) => {
      const name = channel.toString();
      if (!name.startsWith(PREFIX)) return;
      const board = this.boards.get(name.slice(PREFIX.length));
      const msg = decodeLinkMessage(message);
      if (!board || !msg || msg.sender === board.sender) return;
      this.stats.received++;
      board.onLinkMessage(msg);
    });
  }

  async start(waitMs = 3000) {
    // A server must also start while Redis is down or not answering; the retry strategy keeps trying in the background.
    let timer: NodeJS.Timeout | undefined;
    const giveUp = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Redis did not answer')), waitMs);
    });
    await Promise.race([Promise.all([this.pub.connect(), this.sub.connect()]), giveUp])
      .catch(() => {
        this.wasDown = true;
      })
      .finally(() => clearTimeout(timer));
  }

  get status(): 'up' | 'down' {
    return this.pub.status === 'ready' && this.sub.status === 'ready' ? 'up' : 'down';
  }

  join(board: LinkedBoard) {
    this.boards.set(board.id, board);
    this.sub.subscribe(channelOf(board.id)).catch(() => {});
  }

  leave(board: LinkedBoard) {
    if (this.boards.get(board.id) !== board) return;
    this.boards.delete(board.id);
    this.sub.unsubscribe(channelOf(board.id)).catch(() => {});
  }

  publish(boardId: string, msg: LinkMessage) {
    if (this.closed) return;
    this.pub
      .publish(channelOf(boardId), encodeLinkMessage(msg))
      .then(() => this.stats.published++)
      .catch(() => this.stats.publishFailed++);
  }

  close() {
    this.closed = true;
    this.boards.clear();
    // disconnect, not quit: quit would wait for a Redis that may be down
    this.pub.disconnect();
    this.sub.disconnect();
  }
}
