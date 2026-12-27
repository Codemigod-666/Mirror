import { Link } from 'react-router-dom';
import { LogoMark } from '../icons';
import { FeatureBoard } from './landing/FeatureBoard';
import reviewPicture from './landing/review.webp';
import './landing/landing.css';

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
        <FeatureBoard>
          <div className="land-intro">
            <h1>Throw every idea on the board. Sort it out together.</h1>
            <p>Mirro is a shared whiteboard for retros, brainstorms and system design, with an AI that helps to tidy up.</p>
          </div>
        </FeatureBoard>

        <section className="land-review">
          <h2>Then ask the AI what is wrong with your design</h2>
          <figure>
            <img src={reviewPicture} loading="lazy" width={2160} height={1215} alt="A checkout diagram drawn by the AI, next to a comments panel where the AI review points out weak spots in the design." />
            <figcaption>
              <p>The AI drew this checkout from one sentence. Asked for a review, it left three comments, each on the shape it is about.</p>
              <p>Reply to them, fix the design, or delete them. They are ordinary comments, and the boxes are ordinary boxes.</p>
            </figcaption>
          </figure>
        </section>

        <section className="land-end">
          <h2>Your first board is empty. Go and write on it.</h2>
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
