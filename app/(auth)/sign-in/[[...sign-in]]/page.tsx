import type { Metadata } from 'next'
import { SignIn } from '@clerk/nextjs'
import { AuthNotConfigured } from '@/components/auth/AuthNotConfigured'
import { authAppearance } from '@/components/auth/appearance'
import { clerkEnabled } from '@/lib/auth'

export const metadata: Metadata = { title: 'Sign in · Tapecut' }

export default function SignInPage() {
  return clerkEnabled ? <SignIn appearance={authAppearance} /> : <AuthNotConfigured />
}
