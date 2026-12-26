// The look of a shape beyond its colour, shared with everybody and kept after a reload. The board object
// stores plain values under short names; tldraw's own names and allowed values are checked here, because
// a live edit can hold anything. A missing value means the default.
import {
  ArrowShapeArrowheadEndStyle, ArrowShapeArrowheadStartStyle, ArrowShapeKindStyle, DefaultDashStyle, DefaultFillStyle, DefaultFontStyle,
  DefaultHorizontalAlignStyle, DefaultSizeStyle, DefaultVerticalAlignStyle, T, type IndexKey, type TLShape,
} from 'tldraw';
import { DEFAULTS } from './defaults';
import type { BoardObject } from './doc';

type Prop = { values: readonly string[] };
type Key = 'dash' | 'fill' | 'size' | 'font' | 'align' | 'valign' | 'headStart' | 'headEnd' | 'route';
type Row = [field: Key, prop: string, style: Prop, fallback: string];

const dash: Row = ['dash', 'dash', DefaultDashStyle, DEFAULTS.dash];
const fill: Row = ['fill', 'fill', DefaultFillStyle, DEFAULTS.fill];
const size: Row = ['size', 'size', DefaultSizeStyle, DEFAULTS.size];
const font: Row = ['font', 'font', DefaultFontStyle, DEFAULTS.font];
const align: Row = ['align', 'align', DefaultHorizontalAlignStyle, DEFAULTS.align];
const valign: Row = ['valign', 'verticalAlign', DefaultVerticalAlignStyle, DEFAULTS.valign];

// which look each tldraw shape type has
const ROWS: Record<string, Row[]> = {
  note: [size, font, align, valign],
  geo: [dash, fill, size, font, align, valign],
  text: [size, font, ['align', 'textAlign', DefaultHorizontalAlignStyle, 'start']],
  arrow: [
    dash, fill, size, font,
    ['headStart', 'arrowheadStart', ArrowShapeArrowheadStartStyle, DEFAULTS.headStart],
    ['headEnd', 'arrowheadEnd', ArrowShapeArrowheadEndStyle, DEFAULTS.headEnd],
    ['route', 'kind', ArrowShapeKindStyle, DEFAULTS.route],
  ],
  mirro: [dash, fill, size, font, align, valign],
};
const rowsFor = (shapeType: string, textKind: boolean) =>
  (ROWS[shapeType] ?? []).map((r): Row => (r[0] === 'align' && textKind ? [r[0], r[1], r[2], 'start'] : r));

// board object -> tldraw props
export function styleProps(shapeType: string, o: BoardObject): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, prop, style, fallback] of rowsFor(shapeType, o.type === 'text')) {
    const v = o[field];
    out[prop] = v && style.values.includes(v) ? v : fallback;
  }
  if (shapeType === 'arrow') out.bend = o.bend ?? 0;
  if (o.type === 'text') out.scale = o.scale ?? 1;
  return out;
}

// what a shape has besides props: how see-through it is, and its place in the pile
export function placeOf(o: BoardObject): { opacity: number; index?: IndexKey } {
  return { opacity: o.opacity ?? 1, ...(o.z && T.indexKey.isValid(o.z) ? { index: o.z as IndexKey } : {}) };
}

// tldraw shape -> fields of the board object
export function styleFields(s: TLShape, textKind = s.type === 'text'): Partial<BoardObject> {
  const p = s.props as Record<string, unknown>;
  const out: Partial<BoardObject> = { opacity: s.opacity, z: s.index };
  for (const [field, prop] of rowsFor(s.type, textKind)) if (typeof p[prop] === 'string') out[field] = p[prop] as string;
  if (s.type === 'arrow' && typeof p.bend === 'number') out.bend = p.bend;
  if (textKind && typeof p.scale === 'number') out.scale = p.scale;
  return out;
}
