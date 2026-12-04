import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { ClerkProvider } from '@clerk/nextjs'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/anton/400.css'
import '@/styles/tokens.css'
import { authRoutes, clerkEnabled } from '@/lib/auth'

export const metadata: Metadata = {
  title: 'Tapecut',
  description:
    'A small, fast audio editor that runs in your browser: cut samples out of audio and video files, arrange them on a multitrack timeline, export WAV or MP3.',
  icons: { icon: '/favicon.svg' },
}

export const viewport: Viewport = {
  themeColor: '#100e12',
  colorScheme: 'dark',
}

// Mirrors src/styles/tokens.css; Clerk's components can't read CSS variables for colours.
const clerkAppearance = {
  variables: {
    colorPrimary: '#ffb84d',
    colorPrimaryForeground: '#1a1204',
    colorBackground: '#19161c',
    colorForeground: '#fff6e5',
    colorMutedForeground: '#b5aeb9',
    colorMuted: '#211d25',
    colorInput: '#211d25',
    colorInputForeground: '#fff6e5',
    colorBorder: 'rgba(255, 255, 255, 0.13)',
    colorNeutral: '#ffffff',
    colorDanger: '#ff5d6c',
    colorSuccess: '#5fd38d',
    colorShadow: '#000000',
    borderRadius: '8px',
    fontFamily: "'Inter Variable', 'Inter', system-ui, -apple-system, sans-serif",
    fontFamilyMono: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
  },
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {clerkEnabled ? (
          <ClerkProvider
            appearance={clerkAppearance}
            signInUrl={authRoutes.signIn}
            signUpUrl={authRoutes.signUp}
            signInFallbackRedirectUrl={authRoutes.afterSignIn}
            signUpFallbackRedirectUrl={authRoutes.afterSignUp}
          >
            {children}
          </ClerkProvider>
        ) : (
          children
        )}
      </body>
    </html>
  )
}
