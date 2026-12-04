import type { ReactNode } from 'react'
import { SiteHeader } from '@/components/site/SiteHeader'
import { SiteFooter } from '@/components/site/SiteFooter'
import '@/components/site/site.css'
import '@/components/site/redesign.css'

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="site">
      <a href="#main" className="st-skip">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className="st-main" tabIndex={-1}>
        {children}
      </main>
      <SiteFooter />
    </div>
  )
}
