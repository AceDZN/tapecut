import type { CSSProperties } from 'react'
import { BAR_STEP, barsPath } from './waveform'

// These seeded arrays stay stable while the preview's clock updates. Cache only
// deterministic geometry, and let arrays be collected when their owner leaves.
const paths = new WeakMap<readonly number[], string>()

/** A waveform that stretches to fill its box. Colour comes from CSS `color`. */
export function Wave({
  values,
  className,
  style,
}: {
  values: readonly number[]
  className?: string
  style?: CSSProperties
}) {
  let path = paths.get(values)
  if (!path) {
    path = barsPath(values)
    paths.set(values, path)
  }
  return (
    <svg
      className={className ? `st-wave ${className}` : 'st-wave'}
      style={style}
      viewBox={`0 0 ${values.length * BAR_STEP} 100`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  )
}
