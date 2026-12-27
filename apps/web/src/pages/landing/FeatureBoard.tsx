import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { AiIcon } from '../../icons';

const THEMES: { name: string; tone: string; notes: [title: string, text: string][] }[] = [
  {
    name: 'Draw', tone: 'yellow', notes: [
      ['Endless canvas', 'Pan and zoom, no edges'],
      ['Notes, shapes, text', 'All of them hold words'],
      ['Arrows', 'They follow when a shape moves'],
      ['Frames', 'Move one, its notes come along'],
      ['Colours and order', 'The same for everybody'],
      ['Big boards', 'Tested with 2,000 objects'],
    ],
  },
  {
    name: 'Work together', tone: 'blue', notes: [
      ['Live editing', 'Everybody at the same moment'],
      ['Named cursors', 'See who points at what'],
      ['Works offline', 'Edits merge when you are back'],
      ['Your own undo', 'Never takes back a teammate’s work'],
      ['Comments', 'A thread on any object'],
      ['@mentions', 'Ring a teammate’s bell'],
    ],
  },
  {
    name: 'Ask the AI', tone: 'mint', notes: [
      ['Group notes', 'The real one reads your notes'],
      ['Text to diagram', 'Shapes you can edit'],
      ['Summary', 'With action items'],
      ['Design review', 'Comments on the weak spots'],
      ['One-step undo', 'For any AI result, by any editor'],
    ],
  },
  {
    name: 'Keep and share', tone: 'coral', notes: [
      ['Version history', 'Look back, or go back'],
      ['Share links', 'You choose what guests may do'],
      ['Four roles', 'Owner, editor, commenter, viewer'],
      ['Workspaces', 'A team and its boards'],
      ['Templates', 'Retro and user journey'],
      ['Export', 'PNG, SVG or PDF'],
    ],
  },
];
const canDrag = matchMedia('(any-pointer: fine)').matches;
const COUNT = THEMES.reduce((n, t) => n + t.notes.length, 0);

// A fixed mess, so the page looks the same on every visit: 7 and 23 share no factor, so every note gets another note's place.
const messyPlace = (i: number) => (i * 7 + 4) % COUNT;
const lean = (i: number) => ((i * 37) % 15) - 7;
const shift = (i: number, by: number) => ((i * by) % 41) - 20;

/** The features of Mirro as a board: loose sticky notes that can be dragged, and sorted into frames like the AI does. */
export function FeatureBoard({ children }: { children: ReactNode }) {
  const [grouped, setGrouped] = useState(false);
  const [tried, setTried] = useState(false); // the button asks for attention until its first click
  const root = useRef<HTMLElement>(null);
  const moved = useRef(new Map<number, { x: number; y: number }>()); // where a note is, measured from its place in the frame
  const top = useRef(1);

  const notes = () => [...root.current!.querySelectorAll<HTMLElement>('li')];
  const put = (el: HTMLElement, i: number, x: number, y: number, turn: number) => {
    moved.current.set(i, { x, y });
    el.style.transform = `translate(${x}px, ${y}px) rotate(${turn}deg)`;
  };

  useLayoutEffect(() => {
    const arrange = () => {
      const all = notes();
      // offsets do not include transforms, so they are always the tidy places
      const places = all.map((el) => { const frame = el.offsetParent as HTMLElement; return { x: frame.offsetLeft + el.offsetLeft, y: frame.offsetTop + el.offsetTop }; });
      all.forEach((el, i) => {
        const to = places[messyPlace(i)]!;
        if (grouped) put(el, i, 0, 0, 0);
        else put(el, i, to.x - places[i]!.x + shift(i, 17), to.y - places[i]!.y + shift(i, 29), lean(i));
      });
    };
    arrange();
    let width = innerWidth;
    const resized = () => { if (innerWidth !== width) { width = innerWidth; arrange(); } };
    addEventListener('resize', resized);
    return () => removeEventListener('resize', resized);
  }, [grouped]);

  // mouse and pen only: on a phone a finger on a note has to scroll the page
  const grab = (i: number) => (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const el = e.currentTarget;
    const from = moved.current.get(i) ?? { x: 0, y: 0 };
    const start = { x: e.clientX, y: e.clientY };
    el.setPointerCapture(e.pointerId);
    el.classList.add('held');
    el.style.zIndex = String(++top.current);
    const move = (m: globalThis.PointerEvent) => put(el, i, from.x + m.clientX - start.x, from.y + m.clientY - start.y, 0);
    const drop = () => { el.classList.remove('held'); el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', drop); };
    el.addEventListener('pointermove', move);
    el.addEventListener('lostpointercapture', drop);
  };

  let index = 0;
  return (
    <section className={`land-board${grouped ? ' grouped' : ''}`} ref={root} aria-label="Features">
      <div className="land-top">
        {children}
        <div className="land-panel">
          <h2><AiIcon />Group sticky notes</h2>
          <p role="status">{grouped ? `${COUNT} notes sorted into ${THEMES.length} themes.` : `${COUNT} features, all over the place. ${canDrag ? 'Drag them around, or have them sorted.' : 'Have them sorted.'}`}</p>
          {grouped
            ? <button type="button" onClick={() => setGrouped(false)}>Undo</button>
            : <button type="button" className={`primary${tried ? '' : ' land-pulse'}`} onClick={() => { setTried(true); setGrouped(true); }}>Group by theme</button>}
        </div>
      </div>
      <div className="land-frames">
        {THEMES.map((theme) => (
          <section key={theme.name} className="land-frame" data-tone={theme.tone} aria-label={theme.name}>
            <h3>{theme.name}</h3>
            <ul>
              {theme.notes.map(([title, text]) => { const i = index++; return <li key={title} onPointerDown={grab(i)}><h4>{title}</h4><p>{text}</p></li>; })}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
