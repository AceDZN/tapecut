import Link from 'next/link'
import { ArrowRightIcon, LockIcon } from '../Icons'
import { EDITOR_HREF } from '../links'
import { HeroVisual } from './HeroVisual'

export function Hero() {
  return (
    <section className="st-hero" aria-labelledby="hero-title">
      <div className="st-container">
        <div className="st-hero__copy">
          <p className="st-eyebrow">Free audio editor in your browser</p>
          <h1 id="hero-title" className="st-hero__title">
            Cut the sound you need out of any audio or video file.
          </h1>
          <p className="st-hero__lead">
            Open a file, drag across its waveform to select a part, and arrange the pieces on a multitrack
            timeline. Export WAV or MP3 when it sounds right.
          </p>
          <div className="st-hero__actions">
            <Link href={EDITOR_HREF} className="btn btn--primary btn--lg">
              Open the editor
              <ArrowRightIcon size={17} />
            </Link>
          </div>
          <p className="st-hero__note">
            <LockIcon size={15} />
            <span>Free. Runs in your browser. Your files never leave your device.</span>
          </p>
          <p className="st-hero__desktop-note">The editor is built for a desktop browser.</p>
        </div>
        <div className="st-hero__visual">
          <HeroVisual />
        </div>
      </div>
    </section>
  )
}
