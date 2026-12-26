// Other people's cursors and selections. Each browser shares its own through the Yjs awareness of the
// board (never saved), and hands what it receives to tldraw, which draws the cursors with names.
import { InstancePresenceRecordType, react, type Editor, type TLInstancePresence, type TLShapeId } from 'tldraw';
import type { SyncedBoard } from './board';

const SEND_MS = 60;
const COLORS = ['#7c3aed', '#c2410c', '#0f766e', '#be185d', '#1d4ed8', '#a16207', '#15803d', '#b91c1c'];
const colorOf = (key: string) => COLORS[[...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length]!;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function sharePresence(editor: Editor, board: SyncedBoard): () => void {
  const awareness = board.provider.awareness;
  const container = editor.getContainer();

  let cursor: { x: number; y: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = () => {
    timer = undefined;
    awareness.setLocalStateField('cursor', cursor);
  };
  const later = () => (timer ??= setTimeout(send, SEND_MS));
  const onMove = (e: PointerEvent) => {
    const p = editor.screenToPage({ x: e.clientX, y: e.clientY });
    cursor = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
    later();
  };
  const onLeave = () => {
    cursor = null;
    later();
  };
  container.addEventListener('pointermove', onMove, true);
  container.addEventListener('pointerleave', onLeave);
  // at most 50, so selecting a large board does not send thousands of ids to everyone
  const stopSelection = react('share selection', () => {
    const ids = editor.getSelectedShapeIds();
    awareness.setLocalStateField('selected', ids.length > 50 ? [] : ids);
  });

  const stopEditing = react('share editing', () => awareness.setLocalStateField('editing', editor.getEditingShapeId()));

  // everything received is checked, because any member of the board can send it
  const toRecord = (client: number, state: Record<string, any>): TLInstancePresence | null => {
    const { user, cursor: c, selected, editing } = state;
    if (typeof user?.id !== 'string' || typeof user?.name !== 'string') return null;
    return InstancePresenceRecordType.create({
      id: InstancePresenceRecordType.createId(String(client)),
      userId: `user:${user.id}:${client}` as TLInstancePresence['userId'],
      userName: user.name.slice(0, 40),
      color: colorOf(user.id),
      currentPageId: editor.getCurrentPageId(),
      cursor: num(c?.x) && num(c?.y) ? { x: c.x, y: c.y, type: 'default', rotation: 0 } : null,
      selectedShapeIds: Array.isArray(selected) ? selected.filter((s): s is TLShapeId => typeof s === 'string' && s.startsWith('shape:')).slice(0, 50) : [],
      lastActivityTimestamp: Date.now(),
      camera: null,
      screenBounds: null,
      brush: null,
      scribbles: [],
      followingUserId: null,
      chatMessage: '',
      meta: { editing: typeof editing === 'string' && editing.startsWith('shape:') ? editing : null },
    });
  };
  const receive = (clients: number[]) => {
    const put: TLInstancePresence[] = [];
    const gone: TLInstancePresence['id'][] = [];
    for (const client of clients) {
      if (client === awareness.clientID) continue;
      const state = awareness.getStates().get(client);
      const record = state && toRecord(client, state);
      if (record) put.push(record);
      else gone.push(InstancePresenceRecordType.createId(String(client)));
    }
    editor.store.mergeRemoteChanges(() => {
      if (gone.length) editor.store.remove(gone);
      if (put.length) editor.store.put(put);
    });
  };
  const onChange = (c: { added: number[]; updated: number[]; removed: number[] }) => receive([...c.added, ...c.updated, ...c.removed]);
  receive([...awareness.getStates().keys()]);
  awareness.on('change', onChange);

  return () => {
    clearTimeout(timer);
    container.removeEventListener('pointermove', onMove, true);
    container.removeEventListener('pointerleave', onLeave);
    stopSelection();
    stopEditing();
    awareness.off('change', onChange);
    awareness.setLocalStateField('cursor', null);
  };
}
