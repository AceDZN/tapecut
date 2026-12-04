import { clamp } from '../../lib/time'

// ------------------------------------------------------------------ ruler ticks

/** [major step in seconds, allowed subdivision counts (preferred first)] */
const STEPS: [number, number[]][] = [
  [0.01, [5, 2]],
  [0.02, [4, 2]],
  [0.05, [5]],
  [0.1, [10, 5, 2]],
  [0.2, [4, 2]],
  [0.5, [5]],
  [1, [10, 4, 2]],
  [2, [4, 2]],
  [5, [5]],
  [10, [10, 5, 2]],
  [15, [3]],
  [30, [6, 3]],
  [60, [6, 4, 2]],
  [120, [4, 2]],
  [300, [5]],
  [600, [10, 2]],
  [900, [3]],
  [1800, [6, 3]],
  [3600, [6, 4, 2]],
  [7200, [4, 2]],
]

const MIN_LABEL_PX = 74
const MIN_MINOR_PX = 7

export interface TickSteps {
  major: number
  minor: number
  /** major / minor, an integer. */
  ratio: number
  /** formatTime precision for labels at this step. */
  precision: 0 | 1 | 2
}

export function tickSteps(pxPerSec: number): TickSteps {
  let entry = STEPS[STEPS.length - 1]
  for (const s of STEPS) {
    if (s[0] * pxPerSec >= MIN_LABEL_PX) {
      entry = s
      break
    }
  }
  const [major, divs] = entry
  let ratio = 1
  for (const d of divs) {
    if ((major / d) * pxPerSec >= MIN_MINOR_PX) {
      ratio = d
      break
    }
  }
  const precision = major < 0.1 ? 2 : major < 1 ? 1 : 0
  return { major, minor: major / ratio, ratio, precision }
}

// ------------------------------------------------------------------ snapping

export interface SnapHit {
  /** Amount to add to the moving edges so the matched edge lands on `at`. */
  delta: number
  at: number
}

/** Nearest target to any of `edges`, within `threshold` seconds. */
export function findSnap(edges: number[], targets: number[], threshold: number): SnapHit | null {
  let best: SnapHit | null = null
  let bestDist = threshold
  for (const e of edges) {
    for (const t of targets) {
      const d = Math.abs(t - e)
      if (d <= bestDist) {
        bestDist = d
        best = { delta: t - e, at: t }
      }
    }
  }
  return best
}

// ------------------------------------------------------------------ gain / meters

const TAPER = 2

/** Fader position 0..1 -> linear gain 0..max (power taper, so unity sits ~80% up). */
export function posToGain(pos: number, max: number): number {
  return max * Math.pow(clamp(pos, 0, 1), TAPER)
}

export function gainToPos(gain: number, max: number): number {
  return Math.pow(clamp(gain / max, 0, 1), 1 / TAPER)
}

/** Gentle detent at unity so it's easy to land exactly on 0 dB. */
export function detentUnity(gain: number): number {
  return Math.abs(gain - 1) < 0.025 ? 1 : gain
}

export const METER_MIN_DB = -60
export const METER_MAX_DB = 6

/** Linear peak -> 0..1 meter position on a dB scale. */
export function levelToPos(level: number): number {
  if (!(level > 0.000001)) return 0
  const db = 20 * Math.log10(level)
  return clamp((db - METER_MIN_DB) / (METER_MAX_DB - METER_MIN_DB), 0, 1)
}

/** Meter position of a dB value (for gradient stops / 0 dB marker). */
export const dbToMeterPos = (db: number) => (db - METER_MIN_DB) / (METER_MAX_DB - METER_MIN_DB)
