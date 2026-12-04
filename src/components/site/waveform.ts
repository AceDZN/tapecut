/*
 * Deterministic fake waveforms for the site's illustrations. Everything here is
 * seeded so server and client render identical markup (no hydration mismatch).
 */

/** Maps a position 0..1 along the clip to a loudness envelope 0..1. */
export type Envelope = (t: number) => number

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Bar heights in 0..1. */
export function waveform(count: number, seed: number, envelope: Envelope = () => 1, floor = 0.05): number[] {
  const rand = mulberry32(seed)
  const out: number[] = []
  // Low-pass the noise a little so neighbouring bars relate, like real audio does.
  let smooth = 0.5
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1)
    smooth = smooth * 0.4 + rand() * 0.6
    const v = envelope(t) * (0.3 + 0.7 * smooth)
    out.push(Math.min(1, Math.max(floor, v)))
  }
  return out
}

/** Speech: phrases separated by near-silence, syllables within each phrase. */
export function speech(phrases: ReadonlyArray<readonly [number, number]>): Envelope {
  return (t) => {
    for (const [a, b] of phrases) {
      if (t >= a && t <= b) {
        const p = (t - a) / (b - a)
        const shape = Math.sin(Math.PI * p) ** 0.6
        const syllables = 0.55 + 0.45 * Math.abs(Math.sin(p * Math.PI * (2 + (b - a) * 30)))
        return shape * syllables
      }
    }
    return 0.04
  }
}

/** Music: steady body with a beat pulse; optional fade in/out at the ends (0..1 of length). */
export function music(fadeIn = 0, fadeOut = 0, beats = 24): Envelope {
  return (t) => {
    const pulse = 0.62 + 0.3 * Math.abs(Math.cos(t * Math.PI * beats))
    const inGain = fadeIn > 0 ? Math.min(1, t / fadeIn) : 1
    const outGain = fadeOut > 0 ? Math.min(1, (1 - t) / fadeOut) : 1
    return pulse * inGain * outGain
  }
}

/** A short, punchy hit that decays. */
export const hit: Envelope = (t) => (t < 0.06 ? t / 0.06 : Math.exp(-(t - 0.06) * 5))

const r1 = (n: number) => Math.round(n * 10) / 10

export const BAR_STEP = 3
export const BAR_WIDTH = 2.35

/**
 * One path of vertically centred bars. Default geometry fits a
 * `0 0 (count * BAR_STEP) 100` viewBox.
 */
export function barsPath(
  values: readonly number[],
  { x = 0, cy = 50, height = 100, step = BAR_STEP, width = BAR_WIDTH } = {},
): string {
  let d = ''
  for (let i = 0; i < values.length; i++) {
    const h = Math.max(1, values[i] * height)
    d += `M${r1(x + i * step)} ${r1(cy - h / 2)}h${width}v${r1(h)}h-${width}z`
  }
  return d
}
