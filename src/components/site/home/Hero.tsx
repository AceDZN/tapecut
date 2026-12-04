import Link from 'next/link'
import { ArrowRightIcon, LockIcon } from '../Icons'
import { InteractiveDemo } from '../InteractiveDemo'
import { EDITOR_HREF } from '../links'

export function Hero() {
  return (
    <section className="st-hero" aria-labelledby="hero-title">
      <div className="st-container st-hero__layout">
        <div className="st-hero__copy">
          <h1 id="hero-title" className="st-hero__title">
            <span>Cut sound.</span>
            <span>Make it yours.</span>
          </h1>
          <p className="st-hero__lead">
            Pull a sample from audio or video, arrange it on a timeline, and export your mix.
          </p>
          <div className="st-hero__actions">
            <Link href={EDITOR_HREF} className="btn btn--primary btn--lg">
              Open the editor
              <ArrowRightIcon size={27} />
            </Link>
          </div>
          <p className="st-hero__note">
            <LockIcon size={23} />
            <span>Free to use. Files stay on your device.</span>
          </p>
        </div>
        <div className="st-hero__visual">
          <InteractiveDemo />
        </div>
      </div>
    </section>
  )
}
