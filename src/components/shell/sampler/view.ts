import { clamp } from '../../../lib/time'
import type { TimeRange } from '../../../types'

/** The visible window of the sampler waveform, in source seconds. */
export interface View {
  start: number
  dur: number
}

const MIN_VIEW = 0.05

export function clampView(v: View, total: number): View {
  const dur = clamp(v.dur, Math.min(MIN_VIEW, total), total)
  const start = clamp(v.start, 0, Math.max(0, total - dur))
  return { start, dur }
}

/** Zoom by `factor` (<1 = in) keeping time `anchor` at fraction `frac` of the width. */
export function zoomAround(v: View, factor: number, anchor: number, frac: number, total: number): View {
  const dur = clamp(v.dur * factor, Math.min(MIN_VIEW, total), total)
  return clampView({ start: anchor - frac * dur, dur }, total)
}

export function fitRange(r: TimeRange, total: number): View {
  const len = Math.max(0.001, r.end - r.start)
  const pad = Math.max(len * 0.12, 0.02)
  return clampView({ start: r.start - pad, dur: len + pad * 2 }, total)
}

export function sameView(a: View, b: View) {
  return Math.abs(a.start - b.start) < 1e-9 && Math.abs(a.dur - b.dur) < 1e-9
}

const STEPS = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600,
]

/** Smallest "nice" tick step that keeps labels at least `minPx` apart. */
export function tickStep(pxPerSec: number, minPx = 84): number {
  for (const s of STEPS) if (s * pxPerSec >= minPx) return s
  return STEPS[STEPS.length - 1]
}

export function stepPrecision(step: number): 0 | 1 | 2 | 3 {
  if (step < 0.01) return 3
  if (step < 0.1) return 2
  if (step < 1) return 1
  return 0
}

/** Digits worth showing for a time readout when looking at a span of `span` seconds. */
export function readoutPrecision(span: number): 2 | 3 {
  return span < 60 ? 3 : 2
}
