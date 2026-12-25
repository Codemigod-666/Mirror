// Small comment counters on the top right corner of objects, drawn over the canvas.
import { createContext, useContext } from 'react';
import { useEditor, useValue, type TLShapeId } from 'tldraw';
import type { CanvasPins } from './handle';

export const PinsContext = createContext<CanvasPins | null>(null);

export function CommentPins() {
  const editor = useEditor();
  const pins = useContext(PinsContext);
  const placed = useValue(
    'comment pins',
    () => {
      if (!pins) return [];
      const view = editor.getViewportPageBounds();
      return [...pins.counts].flatMap(([id, n]) => {
        const b = editor.getShapePageBounds(`shape:${id}` as TLShapeId);
        if (!b || !view.collides(b)) return [];
        const p = editor.pageToViewport({ x: b.maxX, y: b.minY });
        return [{ id, n, x: Math.round(p.x), y: Math.round(p.y) }];
      });
    },
    [editor, pins],
  );
  return (
    <>
      {placed.map((p) => (
        <button
          key={p.id}
          className="comment-pin"
          data-testid="comment-pin"
          style={{ transform: `translate(${p.x}px, ${p.y}px)` }}
          aria-label={`${p.n} ${p.n === 1 ? 'comment' : 'comments'}, open`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => pins?.onOpen(p.id)}
        >
          {p.n}
        </button>
      ))}
    </>
  );
}
