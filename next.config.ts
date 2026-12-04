import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  env: {
    // Without keys Clerk would otherwise provision a temporary "keyless"
    // application in development. Tapecut must never contact Clerk unless the
    // developer has added their own keys to .env.local.
    NEXT_PUBLIC_CLERK_KEYLESS_DISABLED: 'true',
  },
}

export default nextConfig
