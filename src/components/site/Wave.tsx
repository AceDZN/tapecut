import type { CSSProperties } from 'react'
import { BAR_STEP, barsPath } from './waveform'

/** A waveform that stretches to fill its box. Colour comes from CSS `color`. */
export function Wave({ values, className, style }: { values: readonly number[]; className?: string; style?: CSSProperties }) {
  return (
    <svg
      className={className ? `st-wave ${className}` : 'st-wave'}
      style={style}
      viewBox={`0 0 ${values.length * BAR_STEP} 100`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d={barsPath(values)} />
    </svg>
  )
}
