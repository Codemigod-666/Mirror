// The light shape as real SVG, for exports. Loaded only when somebody exports a board.
import { DefaultFontFaces, getColorValue, type Editor, type SvgExportContext } from 'tldraw';
import { BORDER, LABEL_SIZE, PADDING, TEXT_SIZE, type MirroShape } from './mirro-shape';

const DASH = { draw: undefined, solid: undefined, none: undefined, dashed: '10 8', dotted: '2 6' } as Record<string, string | undefined>;

export function mirroToSvg(editor: Editor, shape: MirroShape, ctx: SvgExportContext) {
  const p = shape.props;
  // tldraw already enlarges the whole group by `scale`
  const w = p.w / p.scale;
  const h = p.h / p.scale;
  const colors = editor.getCurrentTheme().colors[ctx.colorMode];
  const solid = getColorValue(colors, p.color, 'solid');
  const face = DefaultFontFaces[`tldraw_${p.font}`].normal.normal;
  ctx.addExportDef({ key: `mirro-font-${p.font}`, getElement: async () => <style>{await editor.fonts.toEmbeddedCssDeclaration(face)}</style> });

  const boxed = p.kind === 'rect' || p.kind === 'ellipse';
  const line = boxed && p.dash !== 'none' ? BORDER[p.size] : 0;
  const fills = { none: 'none', semi: colors.solid, solid: getColorValue(colors, p.color, 'semi'), pattern: getColorValue(colors, p.color, 'semi'), fill: solid } as Record<string, string>;
  const look = {
    fill: p.kind === 'sticky' ? getColorValue(colors, p.color, 'noteFill') : fills[p.fill] ?? 'none',
    stroke: line ? solid : 'none', strokeWidth: line, strokeDasharray: DASH[p.dash],
  };

  const pad = p.kind === 'text' ? 0 : PADDING;
  const fontSize = p.kind === 'text' ? TEXT_SIZE[p.size] : LABEL_SIZE[p.size];
  const side = p.align.replace('-legacy', '') as 'start' | 'middle' | 'end';
  const fontFamily = `'tldraw_${p.font}', sans-serif`;
  const spans = editor.textMeasure.measureTextSpans(p.text, {
    width: Math.max(1, w), height: h, padding: pad, fontSize, fontFamily, fontWeight: 'normal', fontStyle: 'normal', lineHeight: 1.35, textAlign: side, overflow: 'wrap',
  });
  const textH = Math.max(0, ...spans.map((s) => s.box.y + s.box.h));
  const top = p.kind === 'text' || p.verticalAlign.startsWith('start') ? pad : p.verticalAlign.startsWith('end') ? h - pad - textH : (h - textH) / 2;
  return (
    <>
      {p.kind === 'ellipse'
        ? <ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, (w - line) / 2)} ry={Math.max(0, (h - line) / 2)} {...look} />
        : p.kind !== 'text' && <rect x={line / 2} y={line / 2} width={Math.max(0, w - line)} height={Math.max(0, h - line)} rx={p.kind === 'rect' ? 6 : 2} {...look} />}
      <text fontFamily={fontFamily} fontSize={fontSize} fill={p.kind === 'sticky' ? getColorValue(colors, p.color, 'noteText') : solid} dominantBaseline="central" xmlSpace="preserve">
        {spans.map((s, i) => <tspan key={i} x={s.box.x + pad} y={top + s.box.y + s.box.h / 2}>{s.text.replace(/\n/g, '')}</tspan>)}
      </text>
    </>
  );
}
