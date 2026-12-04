/** Positions and source offsets are percentages of the preview's length. */
export interface PreviewClip {
  id: number
  track: number
  left: number
  width: number
  sample?: boolean
  offset?: number
}

// Analytic upper bounds for the three generated voices. Account for overlap,
// preserving the normal level until the arrangement could exceed headroom.
const VOICE_PEAK_BOUNDS = [0.37, 0.182, 0.063]
export function previewGain(
  clips: readonly PreviewClip[],
  muted: readonly boolean[],
  peakBounds: readonly number[] = VOICE_PEAK_BOUNDS,
) {
  const edges: [number, number][] = []
  for (const clip of clips) {
    if (muted[clip.track]) continue
    const voice = clip.sample ? 1 : clip.track
    const end = Math.min(100, clip.left + clip.width, clip.left + 100 - (clip.offset ?? 0))
    edges.push([clip.left, peakBounds[voice]], [end, -peakBounds[voice]])
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let sum = 0
  let peak = 0.9
  for (const [, delta] of edges) {
    sum += delta
    peak = Math.max(peak, sum)
  }
  return 0.9 / peak
}
