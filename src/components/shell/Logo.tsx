import './logo.css'

/** A waveform cut by the same bracket used for sample selections. */
export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 60 60" aria-hidden="true" className="sh-logo__mark">
      <g fill="var(--accent)">
        <rect x="1" y="24" width="6" height="13" rx="3" />
        <rect x="11" y="17" width="7" height="27" rx="3.5" />
        <rect x="22" y="23" width="6" height="15" rx="3" />
        <rect x="42" y="18" width="7" height="25" rx="3.5" />
        <rect x="53" y="25" width="6" height="11" rx="3" />
      </g>
      <path d="M29 6h14M36 6v48M29 54h14" stroke="var(--accent)" strokeWidth="4.5" strokeLinecap="round" />
    </svg>
  )
}

/** With `href` the logo is a link (e.g. home); without it, a plain label. */
export function Logo({ href }: { href?: string }) {
  const content = (
    <>
      <LogoMark />
      <span className="sh-logo__word">tapecut</span>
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
