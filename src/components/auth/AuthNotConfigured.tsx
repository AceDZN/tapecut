/** Shown on the sign-in / sign-up routes when no Clerk keys are configured. */
export function AuthNotConfigured() {
  return (
    <section className="auth-card" aria-labelledby="auth-off-title">
      <h1 id="auth-off-title" className="auth-card__title">
        Sign-in isn’t set up yet
      </h1>
      <p className="auth-card__body">
        Add <code>NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY</code> and <code>CLERK_SECRET_KEY</code> to{' '}
        <code>.env.local</code>, then restart the dev server.
      </p>
      <div className="auth-card__actions">
        <a className="btn" href="/">
          Home
        </a>
        <a className="btn btn--primary" href="/app">
          Open the editor
        </a>
      </div>
    </section>
  )
}
