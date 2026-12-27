import { Link } from 'react-router-dom';
import { LogoMark } from '../icons';
import boardPicture from './landing/board.webp';
import reviewPicture from './landing/review.webp';
import './landing/landing.css';

// Every feature as a sticky note, grouped by theme: the page shows its features the way a Mirro board would.
const THEMES: { name: string; tone: string; notes: [title: string, text: string][] }[] = [
  {
    name: 'Draw', tone: 'yellow', notes: [
      ['Endless canvas', 'Pan and zoom as far as the session goes.'],
      ['Notes, shapes and text', 'Sticky notes, boxes, ellipses and plain text.'],
      ['Arrows that hold on', 'Move a shape and its arrows follow.'],
      ['Frames', 'Give each part of the board its own area.'],
      ['Colours and alignment', 'Everyone sees the same colours, sizes and order.'],
      ['Big boards', 'Built and tested with 2,000 objects on one board.'],
    ],
  },
  {
    name: 'Work together', tone: 'blue', notes: [
      ['Live editing', 'Many people change one board at the same moment.'],
      ['Named cursors', 'See who is pointing at what.'],
      ['Keep working offline', 'Your edits merge when the connection is back.'],
      ['Your own undo', 'Ctrl+Z takes back your change, never a teammate’s.'],
      ['Comments', 'Start a thread on any object and reply to it.'],
      ['Mentions', 'Write @ and a name to ring that person’s bell.'],
    ],
  },
  {
    name: 'AI facilitator', tone: 'mint', notes: [
      ['Group notes', 'Sort loose sticky notes into named themes.'],
      ['Text to diagram', 'Describe a system and get shapes you can edit.'],
      ['Summary', 'Get the main points and a list of action items.'],
      ['Design review', 'Get comments on the weak spots of your design.'],
      ['Undo for everyone', 'Any editor can remove an AI result in one step.'],
    ],
  },
  {
    name: 'Keep and share', tone: 'coral', notes: [
      ['Version history', 'Look at an older version and bring it back.'],
      ['Share links', 'One link lets people in, with the role you choose.'],
      ['Four roles', 'Owner, editor, commenter and viewer.'],
      ['Workspaces', 'Keep a team and its boards in one place.'],
      ['Templates', 'Start with a retrospective or a user journey.'],
      ['Export', 'Save the board as PNG, SVG or PDF.'],
    ],
  },
];

export default function LandingPage() {
  return (
    <div className="landing">
      <a href="#content" className="skip-link">Skip to content</a>
      <header className="topbar">
        <span className="brand"><LogoMark />Mirro</span>
        <span className="grow" />
        <Link to="/login" className="land-button quiet">Log in</Link>
        <Link to="/signup" className="land-button">Sign up</Link>
      </header>

      <main id="content" tabIndex={-1}>
        <section className="land-hero">
          <h1>Think on one board, together</h1>
          <div className="land-intro">
            <p>Mirro is an online whiteboard for retros, brainstorms and system design. Everyone draws at once, nobody’s work gets lost, and an AI facilitator tidies up.</p>
            <p className="land-actions">
              <Link to="/signup" className="land-button big">Create your first board</Link>
              <a href="#features">See all features</a>
            </p>
          </div>
          <figure>
            <img src={boardPicture} width={2160} height={1215} alt="A Mirro board with nine pieces of shop feedback sorted into named themes, and the cursors of two teammates, Sam and Maya." />
            <figcaption>Nine loose notes, grouped into themes by the AI while Sam and Maya look on.</figcaption>
          </figure>
        </section>

        <section className="land-review">
          <div>
            <h2>Describe a system. Then ask what is wrong with it.</h2>
            <p>One sentence became this checkout diagram. The AI review then left its comments on the shapes they are about, so the team can answer them, fix the design or delete them.</p>
            <p>AI results are normal parts of the board: you can move them, edit them, and undo them.</p>
          </div>
          <figure>
            <img src={reviewPicture} loading="lazy" width={2160} height={1215} alt="A checkout diagram drawn by the AI, next to a comments panel where the AI review points out weak spots in the design." />
          </figure>
        </section>

        <section className="land-features" id="features" aria-labelledby="features-title">
          <h2 id="features-title">Everything Mirro does, on one board</h2>
          <div className="land-board">
            {THEMES.map((theme) => (
              <section key={theme.name} className="land-frame" data-tone={theme.tone} aria-label={theme.name}>
                <h3>{theme.name}</h3>
                <ul>
                  {theme.notes.map(([title, text]) => <li key={title}><h4>{title}</h4><p>{text}</p></li>)}
                </ul>
              </section>
            ))}
          </div>
        </section>

        <section className="land-end">
          <h2>Bring the next meeting to the board</h2>
          <p>Create an account, make a board and send the link.</p>
          <Link to="/signup" className="land-button big">Create your first board</Link>
        </section>
      </main>

      <footer className="land-foot">
        <span>Mirro</span>
        <a href="https://github.com/Codemigod-666/Mirror">Source code on GitHub</a>
      </footer>
    </div>
  );
}
