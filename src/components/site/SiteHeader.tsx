import Link from 'next/link'
import { AccountButton } from '@/components/auth/AccountButton'
import { SiteLogo } from './SiteLogo'
import { NavLinks } from './NavLinks'
import { MobileMenu } from './MobileMenu'
import { EDITOR_HREF } from './links'

export function SiteHeader() {
  return (
    <header className="st-header">
      <div className="st-container st-header__inner">
        <SiteLogo />
        <nav aria-label="Main" className="st-header__nav">
          <NavLinks className="st-nav" />
        </nav>
        <div className="st-header__actions">
          <div className="st-header__account">
            <AccountButton />
          </div>
          <Link href={EDITOR_HREF} className="btn btn--primary st-header__cta">
            Open the editor
          </Link>
          <MobileMenu>
            <AccountButton />
          </MobileMenu>
        </div>
      </div>
    </header>
  )
}
