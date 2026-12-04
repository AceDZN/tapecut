import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteLogo } from '@/components/site/SiteLogo'
import { Wave } from '@/components/site/Wave'
import { speech, waveform } from '@/components/site/waveform'
import '@/components/site/site.css'

export const metadata: Metadata = {
  title: 'Page not found · Tapecut',
  description: 'The page you were looking for doesn’t exist.',
}

const LEFT = waveform(28, 404, speech([[0.05, 0.95]]))
const RIGHT = waveform(28, 405, speech([[0.05, 0.95]]))

export default function NotFound() {
  return (
    <div className="site">
      <header className="st-header st-header--minimal">
        <div className="st-container st-header__inner">
          <SiteLogo />
        </div>
      </header>
      <main id="main" className="st-main st-404">
        <div className="st-container st-404__inner">
          <div className="st-404__art" aria-hidden="true">
            <Wave values={LEFT} />
            <span className="st-404__gap" />
            <Wave values={RIGHT} />
          </div>
          <p className="st-404__code">404</p>
          <h1 className="st-h1">This page doesn’t exist</h1>
          <p className="st-404__body">The link may be old, or the address may have a typo.</p>
          <div className="st-404__actions">
            <Link href="/" className="btn btn--lg">
              Go to the home page
            </Link>
            <Link href="/app" className="btn btn--primary btn--lg">
              Open the editor
            </Link>
          </div>
        </div>
      </main>
    </div>
  )
}
