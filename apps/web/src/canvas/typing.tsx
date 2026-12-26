// The text of an object is one value, so two people typing in it would overwrite each other. Whoever
// starts first has it; the others see the name and can edit when that person is done.
import { useEditor, useValue, type Editor, type TLShape, type TLShapeId, type TLShapePartial } from 'tldraw';

export const typistOf = (editor: Editor, id: TLShapeId) => editor.getCollaboratorsOnCurrentPage().find((c) => c.meta.editing === id);

// A double click on a shape that cannot be edited would put a new text on top of it. An empty change
// tells tldraw that the click was dealt with.
export const ignoreWhileTyping = <S extends TLShape>(editor: Editor, shape: S) =>
  typistOf(editor, shape.id) ? ({ id: shape.id, type: shape.type } as TLShapePartial<S>) : undefined;

export function TypingLabels() {
  const editor = useEditor();
  const labels = useValue(
    'typing labels',
    () =>
      editor.getCollaboratorsOnCurrentPage().flatMap((c) => {
        const b = typeof c.meta.editing === 'string' ? editor.getShapePageBounds(c.meta.editing as TLShapeId) : undefined;
        if (!b || !editor.getViewportPageBounds().collides(b)) return [];
        const p = editor.pageToViewport({ x: b.minX, y: b.minY });
        return [{ id: c.id, name: c.userName, color: c.color, x: Math.round(p.x), y: Math.round(p.y) }];
      }),
    [editor],
  );
  return (
    <>
      {labels.map((l) => (
        <span key={l.id} className="typing-label" data-testid="typing-label" style={{ transform: `translate(${l.x}px, ${l.y}px) translateY(-100%)`, background: l.color }}>
          {l.name} is typing…
        </span>
      ))}
    </>
  );
}
