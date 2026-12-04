import { clerkMiddleware } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { authRoutes, clerkEnabled } from '@/lib/auth'

/**
 * Paths that require a signed-in user (exact path or anything below it).
 * Empty: every route, including the editor, is public for now.
 * To gate the editor later: ['/app']
 */
const protectedPaths: string[] = []

const isProtected = (pathname: string) =>
  protectedPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))

const withClerk = clerkMiddleware(
  async (auth, req) => {
    if (isProtected(req.nextUrl.pathname)) await auth.protect()
  },
  { signInUrl: authRoutes.signIn, signUpUrl: authRoutes.signUp },
)

// Without keys, don't run Clerk at all (no handshake, no keyless mode).
export default clerkEnabled ? withClerk : () => NextResponse.next()

export const config = {
  matcher: [
    // Skip Next internals and static files, unless found in search params.
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp3|wav)).*)',
    '/(api|trpc)(.*)',
  ],
}
