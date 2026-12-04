import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Logo } from '@/components/shell/Logo'
import { AuthArtwork } from '@/components/auth/AuthArtwork'
import '@/components/auth/auth.css'

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <section className="auth-page__main">
        <header className="auth-page__header">
          <Logo href="/" />
          <Link href="/" className="auth-page__home">
            <ArrowLeft size={18} />
            <span>Home</span>
          </Link>
        </header>
        <div className="auth-page__intro">
          <h1>
            Cut, edit, and arrange
            <br />
            audio in your browser.
          </h1>
          <p>A little less software. A lot more making things.</p>
        </div>
        <div className="auth-page__mobile-art">
          <AuthArtwork />
        </div>
        <div className="auth-page__form">{children}</div>
        <footer className="auth-page__footer">
          <Link href="/terms">Terms</Link>
          <span>·</span>
          <Link href="/privacy">Privacy</Link>
        </footer>
      </section>
      <aside className="auth-page__art">
        <AuthArtwork />
      </aside>
    </main>
  )
}
