/**
 * Clerk is optional: without keys the app runs with no auth at all.
 * NEXT_PUBLIC_* values are inlined at build time, so this is the same on the
 * server and in the browser (restart `next dev` after adding keys).
 */
export const clerkEnabled: boolean = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY)

export const authRoutes = {
  signIn: process.env.NEXT_PUBLIC_CLERK_SIGN_IN_URL || '/sign-in',
  signUp: process.env.NEXT_PUBLIC_CLERK_SIGN_UP_URL || '/sign-up',
  afterSignIn: process.env.NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL || '/app',
  afterSignUp: process.env.NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL || '/app',
} as const
