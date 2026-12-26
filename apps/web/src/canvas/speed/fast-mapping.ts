// the object <-> shape mapping for the light shape class (mirro-shape.tsx).
// sticky / rect / ellipse / text -> 'mirro' shape with the stored w, h and plain text, so nothing is
// measured and a sticky keeps its real (non-square) size. Frames and connectors use the bridge's
// mapping to tldraw's frame and arrow. Pass `fastMapping` to bindTldraw and `mirroShapeUtils` to <Tldraw>.
import { DefaultColorStyle, Editor, TLDefaultColorStyle, TLShape, TLShapePartial } from 'tldraw';
import { BoardObject } from '../doc';
import { ShapeMapping, fromShape as tldrawFromShape, objectId, shapeId, toShape as tldrawToShape } from '../tldraw-bridge';
import { placeOf, styleFields, styleProps } from '../styles';
import { MIRRO_SHAPE, MirroKind, MirroShape } from './mirro-shape';

const COLORS = new Set<string>(DefaultColorStyle.values);
const colorOf = (o: BoardObject): TLDefaultColorStyle =>
  (o.color && COLORS.has(o.color) ? o.color : o.type === 'sticky' ? 'yellow' : 'black') as TLDefaultColorStyle;
const isMirroType = (t: BoardObject['type']): t is MirroKind => t === 'sticky' || t === 'rect' || t === 'ellipse' || t === 'text';

// A sticky, rect, ellipse or text drawn with the toolbar is a tldraw note, geo or text shape on the tab
// that drew it (other tabs and later loads get a 'mirro' shape). Such a shape keeps its tldraw type
// here, so remote edits and undo update it in place instead of replacing it (which would drop the
// arrow bindings to it and move it to the front).
export function fastToShape(o: BoardObject, cur?: TLShape): TLShapePartial {
  if (!isMirroType(o.type)) return tldrawToShape(o);
  if (cur && cur.type !== MIRRO_SHAPE) {
    const own = tldrawToShape(o);
    if (own.type === cur.type) return own;
  }
  return {
    id: shapeId(o.id),
    type: MIRRO_SHAPE,
    x: o.x,
    y: o.y,
    ...placeOf(o),
    props: { ...styleProps(MIRRO_SHAPE, o), kind: o.type, w: Math.max(o.w, 1), h: Math.max(o.h, 1), text: o.text ?? '', color: colorOf(o) },
  } as TLShapePartial;
}

export function fastFromShape(editor: Editor, s: TLShape): BoardObject | null {
  if (s.type !== MIRRO_SHAPE) return tldrawFromShape(editor, s);
  const m = s as MirroShape;
  const p = editor.getShapePageTransform(m).point();
  const parentId = m.parentId.startsWith('shape:') ? objectId(m.parentId) : null;
  return { ...styleFields(m, m.props.kind === 'text'), id: objectId(m.id), type: m.props.kind, x: p.x, y: p.y, w: m.props.w, h: m.props.h, text: m.props.text, color: m.props.color, parentId };
}

export const fastMapping: ShapeMapping = { toShape: fastToShape, fromShape: fastFromShape };
