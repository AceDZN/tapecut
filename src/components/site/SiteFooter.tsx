import Link from 'next/link'
import { SiteLogo } from './SiteLogo'
import { CONTACT_EMAIL } from './links'

export function SiteFooter() {
  const year = new Date().getFullYear()
  return (
    <footer className="st-footer">
      <div className="st-container">
        <div className="st-footer__top">
          <div className="st-footer__brand">
            <SiteLogo />
            <p className="st-footer__tagline">
              A browser audio editor for cutting samples out of audio and video files.
            </p>
          </div>
          <nav aria-label="Footer">
            <ul className="st-footer__links">
              <li><Link href="/about">About</Link></li>
              <li><Link href="/terms">Terms</Link></li>
              <li><Link href="/privacy">Privacy</Link></li>
              <li><a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></li>
            </ul>
          </nav>
        </div>
        <div className="st-footer__base">
          <p>© {year} Tapecut</p>
          <p>Free to use. Your files are processed on your device.</p>
        </div>
      </div>
    </footer>
  )
}
