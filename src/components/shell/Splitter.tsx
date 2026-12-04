import { useCallback, useRef, useState, type RefObject } from 'react'
import { clamp } from '../../lib/time'
import { readLocal, writeLocal } from './platform'

const KEY = 'tapecut.layout.split'
const DEFAULT_RATIO = 0.38
/** Keep in sync with the grid template in shell.css. */
const MIN_UPPER = 230
const MIN_LOWER = 200
const SPLIT_H = 8

export function useSplitRatio() {
  const [ratio, setRatioState] = useState(() => {
    const r = readLocal<number>(KEY, DEFAULT_RATIO)
    return typeof r === 'number' && r > 0.05 && r < 0.95 ? r : DEFAULT_RATIO
  })
  const setRatio = useCallback((r: number, persist = false) => {
    setRatioState(r)
    if (persist) writeLocal(KEY, r)
  }, [])
  const reset = useCallback(() => {
    setRatioState(DEFAULT_RATIO)
    writeLocal(KEY, DEFAULT_RATIO)
  }, [])
  return [ratio, setRatio, reset] as const
}

interface Props {
  containerRef: RefObject<HTMLElement | null>
  ratio: number
  onChange: (ratio: number, persist?: boolean) => void
  onReset: () => void
}

/** Horizontal divider between the upper panels and the timeline. */
export function Splitter({ containerRef, ratio, onChange, onReset }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; grab: number; last: number } | null>(null)

  const measure = () => {
    const container = containerRef.current
    const upper = container?.querySelector<HTMLElement>('.sh-upper')
    if (!container || !upper) return null
    const top = upper.getBoundingClientRect().top
    const available = container.getBoundingClientRect().bottom - top - SPLIT_H
    if (available <= 0) return null
    const lo = Math.min(0.5, MIN_UPPER / available)
    const hi = Math.max(lo, (available - MIN_LOWER) / available)
    return { top, available, lo, hi }
  }

  const ratioAt = (clientY: number, grab: number) => {
    const m = measure()
    if (!m) return ratio
    return clamp((clientY - grab - m.top) / m.available, m.lo, m.hi)
  }

  const nudge = (delta: number) => {
    const m = measure()
    if (!m) return
    // Start from the rendered (possibly CSS-clamped) position so the first press always moves.
    const upperH = containerRef.current?.querySelector<HTMLElement>('.sh-upper')?.getBoundingClientRect().height
    const current = upperH ? upperH / m.available : ratio
    onChange(clamp(current + delta, m.lo, m.hi), true)
  }

  return (
    <div
      ref={ref}
      className="sh-splitter"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize sampler and timeline"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        drag.current = { pointerId: e.pointerId, grab: e.clientY - r.top, last: ratio }
        e.currentTarget.setPointerCapture(e.pointerId)
        e.currentTarget.dataset.dragging = 'true'
        document.documentElement.dataset.resizing = 'row'
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d || d.pointerId !== e.pointerId) return
        d.last = ratioAt(e.clientY, d.grab)
        onChange(d.last)
      }}
      onPointerUp={(e) => {
        const d = drag.current
        if (!d || d.pointerId !== e.pointerId) return
        drag.current = null
        delete e.currentTarget.dataset.dragging
        delete document.documentElement.dataset.resizing
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        onChange(d.last, true)
      }}
      onPointerCancel={(e) => {
        drag.current = null
        delete e.currentTarget.dataset.dragging
        delete document.documentElement.dataset.resizing
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.1 : 0.03
        if (e.key === 'ArrowUp') nudge(-step)
        else if (e.key === 'ArrowDown') nudge(step)
        else if (e.key === 'Enter') onReset()
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <span className="sh-splitter__line" aria-hidden="true" />
      <span className="sh-splitter__grip" aria-hidden="true" />
    </div>
  )
}
