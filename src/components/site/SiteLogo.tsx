import Link from 'next/link'

/* Same mark as src/components/shell/Logo.tsx, copied so site pages don't depend on editor styles. */
export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="st-logo__mark">
      <rect x="0.5" y="0.5" width="23" height="23" rx="6.5" fill="rgba(255,184,77,0.14)" stroke="rgba(255,184,77,0.35)" />
      <g fill="#ffb84d">
        <rect x="4.5" y="10" width="2" height="4" rx="1" />
        <rect x="7.75" y="7" width="2" height="10" rx="1" />
        <rect x="14.25" y="5.5" width="2" height="13" rx="1" />
        <rect x="17.5" y="9" width="2" height="6" rx="1" />
      </g>
      <path d="M13.6 4.2 10.4 19.8" stroke="#eceef2" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

export function SiteLogo() {
  return (
    <Link href="/" className="st-logo">
      <LogoMark />
      <span className="st-logo__word">Tapecut</span>
    </Link>
  )
}
