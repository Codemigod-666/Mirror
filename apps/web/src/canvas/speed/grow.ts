// Light shapes have a stored size, so when this user changes the text or its look the shape is measured
// once and made big enough. Changes from other people arrive with the size already right.
import type { Editor, TLShape } from 'tldraw';
import { LABEL_SIZE, MIRRO_SHAPE, PADDING, TEXT_SIZE, type MirroShape, type MirroShapeProps } from './mirro-shape';

function measure(editor: Editor, p: MirroShapeProps, maxWidth: number | null) {
  const size = editor.textMeasure.measureText(p.text || ' ', {
    fontStyle: 'normal',
    fontWeight: 'normal',
    fontFamily: `var(--tl-font-${p.font})`,
    fontSize: p.kind === 'text' ? TEXT_SIZE[p.size] * p.scale : LABEL_SIZE[p.size],
    lineHeight: 1.35,
    maxWidth,
    padding: '0px',
  });
  return { w: Math.ceil(size.w), h: Math.ceil(size.h) };
}

const WATCHED = ['text', 'size', 'font', 'scale', 'w', 'h'] as const;

export function growWithText(editor: Editor): () => void {
  return editor.sideEffects.registerBeforeChangeHandler('shape', (prev: TLShape, next: TLShape, source) => {
    if (source !== 'user' || next.type !== MIRRO_SHAPE || prev.type !== MIRRO_SHAPE) return next;
    const a = (prev as MirroShape).props;
    const b = (next as MirroShape).props;
    if (WATCHED.every((k) => a[k] === b[k])) return next;
    let { w, h } = b;
    if (b.kind === 'text') {
      // text as wide as its longest line stays that way; a chosen width is kept and the lines wrap
      const hugging = a.w === b.w && a.scale === b.scale && Math.abs(measure(editor, a, null).w - a.w) <= 4;
      const m = measure(editor, b, hugging ? null : w);
      if (hugging) w = m.w + 1;
      h = m.h;
    } else {
      h = Math.max(h, b.text ? measure(editor, b, Math.max(1, w - 2 * PADDING)).h + 2 * PADDING : 1);
    }
    return w === b.w && h === b.h ? next : ({ ...next, props: { ...b, w, h } } as TLShape);
  });
}
