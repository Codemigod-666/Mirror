import type { BoardObject } from '../canvas/doc';

// The canvas colours, for notes (FILL) and for lines and text (INK). tldraw's own list would pull the canvas into this page.
const FILL: Record<string, string> = {
  black: '#fce19c', grey: '#c0cad3', white: '#ffffff', yellow: '#fed49a', orange: '#faa475', red: '#fc8282', 'light-red': '#f7a5a1',
  green: '#6fc896', 'light-green': '#98d08a', blue: '#8aa3ff', 'light-blue': '#9bc4fd', violet: '#db91fd', 'light-violet': '#dfb0f9',
};
const INK: Record<string, string> = {
  black: '#1d1d1d', grey: '#9fa8b2', white: '#ffffff', yellow: '#f1ac4b', orange: '#e16919', red: '#e03131', 'light-red': '#f87777',
  green: '#099268', 'light-green': '#4cb05e', blue: '#4465e9', 'light-blue': '#4ba1f1', violet: '#ae3ec9', 'light-violet': '#e085f4',
};

const WIDTH: Record<string, number> = { s: 2, m: 3.5, l: 5, xl: 10 };
const FONT: Record<string, number> = { s: 18, m: 22, l: 26, xl: 32 };
const SIDE: Record<string, string> = { start: 'flex-start', middle: 'center', end: 'flex-end' };

// A simple drawing of a stored version. Plain SVG, so it can never write to the live board.
export function BoardPreview({ objects }: { objects: BoardObject[] }) {
  if (!objects.length) return <p className="muted preview-empty">This version is an empty board.</p>;
  const xs = objects.flatMap((o) => [o.x, o.x + o.w]);
  const ys = objects.flatMap((o) => [o.y, o.y + o.h]);
  const min = (a: number[]) => a.reduce((m, v) => Math.min(m, v), Infinity);
  const max = (a: number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity);
  const [x, y] = [min(xs) - 40, min(ys) - 40];
  const [w, h] = [max(xs) - x + 40, max(ys) - y + 40];
  // frames and connectors below the rest
  const order = (o: BoardObject) => (o.type === 'frame' ? 0 : o.type === 'connector' ? 1 : 2);
  return (
    <svg viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label={`Preview with ${objects.length} objects`}>
      <defs>
        <marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="#1d1d1d" /></marker>
      </defs>
      {[...objects].sort((a, b) => order(a) - order(b) || (a.z && b.z ? (a.z < b.z ? -1 : 1) : 0)).map((o) => {
        const ink = INK[o.color ?? 'black'] ?? INK.black;
        const cx = o.x + o.w / 2;
        if (o.type === 'connector') return <line key={o.id} x1={o.x} y1={o.y} x2={o.x + o.w} y2={o.y + o.h} stroke={ink} strokeWidth={WIDTH[o.size ?? 'm'] ?? 3} opacity={o.opacity} markerEnd="url(#tip)" />;
        const line = WIDTH[o.size ?? 'm'] ?? 3;
        const dashes = o.dash === 'dashed' ? `${line * 3} ${line * 2}` : o.dash === 'dotted' ? `0 ${line * 2}` : undefined;
        const filled = !!o.fill && !['none', 'semi'].includes(o.fill);
        const box = { stroke: ink, strokeWidth: line, strokeDasharray: dashes, strokeLinecap: 'round' as const, fill: o.type === 'frame' ? '#fff' : filled ? ink : 'none', fillOpacity: filled ? (o.fill === 'fill' ? 1 : 0.2) : undefined };
        const [across, down] = [SIDE[o.align ?? (o.type === 'text' ? 'start' : 'middle')], o.type === 'text' ? 'flex-start' : SIDE[o.valign ?? 'middle']];
        return (
          <g key={o.id} opacity={o.opacity}>
            {o.type === 'sticky' && <rect x={o.x} y={o.y} width={o.w} height={o.h} rx={2} fill={FILL[o.color ?? 'yellow'] ?? FILL.yellow} />}
            {(o.type === 'rect' || o.type === 'frame') && <rect x={o.x} y={o.y} width={o.w} height={o.h} {...box} strokeWidth={o.type === 'frame' ? 1 : line} />}
            {o.type === 'ellipse' && <ellipse cx={cx} cy={o.y + o.h / 2} rx={o.w / 2} ry={o.h / 2} {...box} />}
            {o.text && (o.type === 'frame' ? (
              <text x={o.x} y={o.y - 8} fontSize={16} fill="#1d1d1d">{o.text}</text>
            ) : (
              <foreignObject x={o.x} y={o.y} width={o.w} height={o.h}>
                <div className={`preview-text preview-${o.type}`} style={{ color: o.type === 'sticky' ? '#1d1d1d' : ink, justifyContent: across, alignItems: down, textAlign: across === 'center' ? 'center' : across === 'flex-end' ? 'right' : 'left', fontSize: (FONT[o.size ?? 'm'] ?? 22) * (o.scale ?? 1) }}><span>{o.text}</span></div>
              </foreignObject>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
