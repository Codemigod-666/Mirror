// Ready-made boards. Positions start at 0,0; the canvas moves them to a free place.
import type { BoardObject } from './doc';

export type TemplateName = 'retro' | 'journey';
type Item = Pick<BoardObject, 'type' | 'x' | 'y' | 'w' | 'h' | 'text'> & Partial<BoardObject>;

const NOTE = 180;

function retro(): Item[] {
  const columns: [string, string, string[]][] = [
    ['Went well', 'light-green', ['What should we keep doing?', 'Who helped you?']],
    ['To improve', 'light-red', ['What slowed us down?', 'What surprised us?']],
    ['Action items', 'light-blue', ['What will we change? Who does it?', 'By when?']],
  ];
  return [
    { type: 'text', x: 0, y: 0, w: 700, h: 50, text: 'Retrospective', size: 'l' },
    ...columns.flatMap(([title, color, notes], c): Item[] => {
      const x = c * 500;
      return [
        { type: 'frame', x, y: 100, w: 460, h: 560, text: title },
        ...notes.map((text, i): Item => ({ type: 'sticky', x: x + 35 + i * (NOTE + 30), y: 160, w: NOTE, h: NOTE, text, color, size: 's' })),
      ];
    }),
  ];
}

function journey(): Item[] {
  const steps = ['Discover', 'Sign up', 'First use', 'Come back'];
  const rows: [string, string, string[]][] = [
    ['Does', 'yellow', ['Sees a link from a friend', 'Creates an account', 'Makes a first board', 'Opens the board again']],
    ['Thinks', 'light-blue', ['Is this for me?', 'How long will this take?', 'Where do I start?', 'What has changed?']],
    ['Feels', 'light-violet', ['Curious', 'Careful', 'Proud, or lost', 'At home']],
    ['We can improve', 'light-green', ['', '', '', '']],
  ];
  const at = (c: number) => 220 + c * 230;
  return [
    { type: 'text', x: 0, y: 0, w: 700, h: 50, text: 'User journey', size: 'l' },
    ...steps.map((text, c): Item => ({ type: 'rect', x: at(c), y: 90, w: 200, h: 70, text })),
    ...steps.slice(1).map((_, c): Item => ({ type: 'connector', x: at(c) + 200, y: 125, w: 30, h: 0, text: '' })),
    ...rows.flatMap(([label, color, notes], r): Item[] => [
      { type: 'text', x: 0, y: 260 + r * 210, w: 200, h: 65, text: label, size: 's' },
      ...notes.map((text, c): Item => ({ type: 'sticky', x: at(c) + 10, y: 190 + r * 210, w: NOTE, h: NOTE, text, color, size: 's' })),
    ]),
  ];
}

const TEMPLATES: Record<TemplateName, () => Item[]> = { retro, journey };

// to the right of everything on the board, so it never covers anyone's work
export function templateFor(name: TemplateName, board: BoardObject[]): BoardObject[] {
  const right = board.reduce((m, o) => Math.max(m, o.x, o.x + o.w), -Infinity);
  const top = board.reduce((m, o) => Math.min(m, o.y, o.y + o.h), Infinity);
  const [dx, dy] = board.length ? [Math.round(right + 200), Math.round(top)] : [0, 0];
  return TEMPLATES[name]().map((o) => ({ ...o, id: crypto.randomUUID(), x: o.x + dx, y: o.y + dy }));
}
