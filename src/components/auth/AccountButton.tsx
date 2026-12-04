'use client'

import { Show, UserButton } from '@clerk/nextjs'
import { authRoutes, clerkEnabled } from '../../lib/auth'

function SignInLink() {
  // A plain link (not next/link) so leaving the editor fully tears down its audio context.
  return (
    <a href={authRoutes.signIn} className="btn btn--ghost">
      Sign in
    </a>
  )
}

export function AccountButton() {
  // Clerk components throw outside <ClerkProvider>, which only exists when keys are set.
  if (!clerkEnabled) return <SignInLink />
  return (
    <Show when="signed-in" fallback={<SignInLink />}>
      <UserButton />
    </Show>
  )
}
