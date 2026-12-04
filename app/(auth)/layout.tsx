import type { ReactNode } from 'react'
import { Logo } from '@/components/shell/Logo'
import '@/components/auth/auth.css'

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-page__logo">
        <Logo href="/" />
      </div>
      {children}
    </main>
  )
}
