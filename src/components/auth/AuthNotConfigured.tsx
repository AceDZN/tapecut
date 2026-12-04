import Link from 'next/link'
import { ArrowRight, LockKeyhole } from 'lucide-react'

/** Honest fallback: guests can edit without pretending that authentication succeeded. */
export function AuthNotConfigured({ signUp = false }: { signUp?: boolean }) {
  return (
    <section className="auth-card" aria-labelledby="auth-off-title">
      <h1 id="auth-off-title" className="auth-card__title">
        {signUp ? 'Sign up.' : 'Sign in.'}
      </h1>
      <p className="auth-card__subtitle">Continue to Tapecut.</p>
      <button
        className="auth-card__google"
        type="button"
        disabled
        title="Sign-in is not configured on this instance"
      >
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.6 4.6 0 0 1-2 3v2.5h3.3c2-1.8 2.9-4.4 2.9-7.4Z"
          />
          <path
            fill="#34A853"
            d="M12 22c2.7 0 5-1 6.7-2.4L15.4 17c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3v2.6A10 10 0 0 0 12 22Z"
          />
          <path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.5H3a10 10 0 0 0 0 9l3.4-2.6Z" />
          <path
            fill="#EA4335"
            d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A9.6 9.6 0 0 0 12 2a10 10 0 0 0-9 5.5l3.4 2.6A6 6 0 0 1 12 6Z"
          />
        </svg>
        Continue with Google
      </button>
      <div className="auth-card__divider">
        <span />
        or
        <span />
      </div>
      <label className="auth-card__label" htmlFor="unconfigured-email">
        Email address
      </label>
      <input
        id="unconfigured-email"
        className="auth-card__input"
        type="email"
        placeholder="you@example.com"
        disabled
      />
      <p className="auth-card__notice">
        <LockKeyhole size={16} />
        <span>Sign-in is not configured on this instance. The editor is free to use without an account.</span>
      </p>
      <Link href="/app" className="auth-card__primary">
        Open the editor
        <ArrowRight size={22} />
      </Link>
      <p className="auth-card__switch">
        {signUp ? 'Already have an account?' : 'New to Tapecut?'}{' '}
        <Link href={signUp ? '/sign-in' : '/sign-up'}>{signUp ? 'Sign in' : 'Create account'}</Link>
      </p>
    </section>
  )
}
