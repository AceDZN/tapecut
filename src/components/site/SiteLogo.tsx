import Link from 'next/link'
import { LogoMark } from '../shell/Logo'
export { LogoMark } from '../shell/Logo'

export function SiteLogo() {
  return (
    <Link href="/" className="st-logo" aria-label="Tapecut home">
      <LogoMark size={56} />
      <span className="st-logo__word">tapecut</span>
    </Link>
  )
}
