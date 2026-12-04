import './logo.css'

/** Tapecut mark: a row of waveform bars split by a diagonal cut. */
export function LogoMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="sh-logo__mark">
      <rect x="0.5" y="0.5" width="23" height="23" rx="6.5" fill="var(--accent-soft)" stroke="rgba(255,184,77,0.35)" />
      <g fill="var(--accent)">
        <rect x="4.5" y="10" width="2" height="4" rx="1" />
        <rect x="7.75" y="7" width="2" height="10" rx="1" />
        <rect x="14.25" y="5.5" width="2" height="13" rx="1" />
        <rect x="17.5" y="9" width="2" height="6" rx="1" />
      </g>
      <path d="M13.6 4.2 10.4 19.8" stroke="var(--text)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

/** With `href` the logo is a link (e.g. home); without it, a plain label. */
export function Logo({ href }: { href?: string }) {
  const content = (
    <>
      <LogoMark />
      <span className="sh-logo__word">Tapecut</span>
    </>
  )
  if (href) {
    return (
      <a className="sh-logo" href={href} aria-label="Tapecut home">
        {content}
      </a>
    )
  }
  return <div className="sh-logo">{content}</div>
}
