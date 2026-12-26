// Moving a frame takes along what lies on it. On the board every shape stays independent (its own
// position in the document), so this only moves the others by the same distance.
import { react, type Editor, type TLFrameShape, type TLShape, type TLShapeId } from 'tldraw';

type Start = { x: number; y: number; items: { id: TLShapeId; type: TLShape['type']; x: number; y: number }[] };

export function framesCarryShapes(editor: Editor): () => void {
  // what each dragged frame held when the drag began, so shapes it passes over are not picked up
  const starts = new Map<TLShapeId, Start>();
  let carrying = false;
  const dragging = () => editor.isIn('select.translating');
  const stopReset = react('frame drag ended', () => {
    if (!dragging()) starts.clear();
  });

  const contents = (frame: TLFrameShape): Start => {
    const selected = new Set(editor.getSelectedShapeIds());
    const { w, h } = frame.props;
    const items: Start['items'] = [];
    for (const s of editor.getCurrentPageShapes()) {
      if (s.id === frame.id || selected.has(s.id)) continue;
      // an attached arrow follows the shapes it connects
      if (s.type === 'arrow' && editor.getBindingsFromShape(s, 'arrow').length) continue;
      const c = editor.getShapePageBounds(s)?.center;
      if (c && c.x >= frame.x && c.x <= frame.x + w && c.y >= frame.y && c.y <= frame.y + h) items.push({ id: s.id, type: s.type, x: s.x, y: s.y });
    }
    return { x: frame.x, y: frame.y, items };
  };

  const stop = editor.sideEffects.registerAfterChangeHandler('shape', (prev, next, source) => {
    if (carrying || source !== 'user' || prev.type !== 'frame' || next.type !== 'frame') return;
    if (prev.x === next.x && prev.y === next.y) return;
    if (prev.props.w !== next.props.w || prev.props.h !== next.props.h || editor.isIn('select.resizing')) return;
    let start = starts.get(next.id);
    if (!start) {
      // Alt + drag makes a copy of the frame only
      if (dragging() && editor.inputs.getAltKey()) return;
      start = contents(prev);
      if (dragging()) starts.set(next.id, start);
    }
    const dx = next.x - start.x;
    const dy = next.y - start.y;
    carrying = true;
    try {
      editor.updateShapes(start.items.map((i) => ({ id: i.id, type: i.type, x: i.x + dx, y: i.y + dy })));
    } finally {
      carrying = false;
    }
  });
  return () => {
    stop();
    stopReset();
  };
}
