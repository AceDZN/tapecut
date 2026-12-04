import type { Metadata } from 'next'
import { SignUp } from '@clerk/nextjs'
import { AuthNotConfigured } from '@/components/auth/AuthNotConfigured'
import { authAppearance } from '@/components/auth/appearance'
import { clerkEnabled } from '@/lib/auth'

export const metadata: Metadata = { title: 'Sign up · Tapecut' }

export default function SignUpPage() {
  return clerkEnabled ? <SignUp appearance={authAppearance} /> : <AuthNotConfigured signUp />
}
