// Spike entry. Opens the board at once, or with ?list=1 first shows a stand-in for the board list
// (one "Open board" button) that loads the canvas code in the background (task 26, ?preload=0 to skip).
import { preloadable } from './speed/preload';

const q = new URLSearchParams(location.search);
const canvas = preloadable(() => import('./tldraw'));

if (q.get('list') === '1') {
  const root = document.getElementById('root')!;
  root.innerHTML = '<button id="open-board" style="margin:40px;font-size:20px">Open board</button>';
  if (q.get('preload') !== '0') canvas.whenIdle();
  document.getElementById('open-board')!.addEventListener('click', async () => {
    const t0 = performance.now();
    root.innerHTML = '';
    (await canvas()).start(t0);
  });
} else {
  void canvas().then((m) => m.start(0));
}
