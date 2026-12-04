import type { Peaks } from '../types'

const BASE_SAMPLES_PER_PEAK = 256
/** Keep peak data around ~1M buckets (8 MB) even for multi-hour files. */
const MAX_BUCKETS = 1_000_000

export function chooseSamplesPerPeak(frames: number): number {
  let spp = BASE_SAMPLES_PER_PEAK
  while (frames / spp > MAX_BUCKETS) spp *= 2
  return spp
}

/**
 * Fill peak buckets [fromBucket, toBucket) of `out` with min/max of the mono
 * mix (average of all channels). `out` is interleaved [min, max, ...].
 */
export function computePeaksRange(
  channels: Float32Array[],
  samplesPerPeak: number,
  out: Float32Array,
  fromBucket: number,
  toBucket: number,
): void {
  const n = channels.length
  const frames = n ? channels[0].length : 0
  const inv = n ? 1 / n : 0
  for (let b = fromBucket; b < toBucket; b++) {
    const s0 = b * samplesPerPeak
    const s1 = Math.min(frames, s0 + samplesPerPeak)
    let min = Infinity
    let max = -Infinity
    if (n === 1) {
      const c0 = channels[0]
      for (let i = s0; i < s1; i++) {
        const v = c0[i]
        if (v < min) min = v
        if (v > max) max = v
      }
    } else if (n === 2) {
      const c0 = channels[0]
      const c1 = channels[1]
      for (let i = s0; i < s1; i++) {
        const v = (c0[i] + c1[i]) * 0.5
        if (v < min) min = v
        if (v > max) max = v
      }
    } else {
      for (let i = s0; i < s1; i++) {
        let v = 0
        for (let c = 0; c < n; c++) v += channels[c][i]
        v *= inv
        if (v < min) min = v
        if (v > max) max = v
      }
    }
    if (s1 <= s0) min = max = 0
    out[b * 2] = Math.max(-1, Math.min(1, min))
    out[b * 2 + 1] = Math.max(-1, Math.min(1, max))
  }
}

export function bucketCount(frames: number, samplesPerPeak: number): number {
  return Math.ceil(frames / samplesPerPeak)
}

/** Synchronous version (tests, small buffers). */
export function computePeaks(channels: Float32Array[], samplesPerPeak?: number): Peaks {
  const frames = channels[0]?.length ?? 0
  const spp = samplesPerPeak ?? chooseSamplesPerPeak(frames)
  const buckets = bucketCount(frames, spp)
  const data = new Float32Array(buckets * 2)
  computePeaksRange(channels, spp, data, 0, buckets)
  return { samplesPerPeak: spp, data }
}

/** Let the browser paint / handle input between chunks of work. */
export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Time-sliced peak computation: works in ~8 ms slices so the UI never
 * freezes, even for hour-long files.
 */
export async function computePeaksAsync(
  channels: Float32Array[],
  onProgress?: (fraction: number) => void,
): Promise<Peaks> {
  const frames = channels[0]?.length ?? 0
  const spp = chooseSamplesPerPeak(frames)
  const buckets = bucketCount(frames, spp)
  const data = new Float32Array(buckets * 2)
  let b = 0
  let step = Math.max(1, Math.floor(65536 / spp))
  while (b < buckets) {
    const t0 = performance.now()
    do {
      const to = Math.min(buckets, b + step)
      computePeaksRange(channels, spp, data, b, to)
      b = to
    } while (b < buckets && performance.now() - t0 < 8)
    // Adapt chunk size so a slow device still yields often.
    if (performance.now() - t0 > 16) step = Math.max(1, step >> 1)
    onProgress?.(buckets ? b / buckets : 1)
    if (b < buckets) await yieldToMain()
  }
  return { samplesPerPeak: spp, data }
}
