/**
 * Clip scheduling shared by realtime playback (engine.ts) and offline export
 * (export.ts), so what you hear is exactly what you export.
 *
 * The pure part (planClips & friends) runs in node for tests. scheduleVoice is
 * the only Web Audio code here.
 */
import type { Clip, Track } from '../types'

/** Length of the click-preventing micro-ramps at hard edges, in seconds. */
export const DECLICK = 0.004
/** Line segments used to approximate one fade curve. */
const FADE_SEGMENTS = 32
const EPS = 1e-9

export interface EnvPoint {
  /** Timeline time, seconds. */
  t: number
  /** Linear gain. */
  v: number
}

export interface VoicePlan {
  clip: Clip
  /** Timeline time the voice starts (>= window.from). */
  start: number
  /** Timeline time the voice stops (<= window.to). */
  end: number
  /** Source time (seconds) that plays at `start`. */
  offset: number
  /**
   * Gain automation: first point at `start`, last at `end`, linear in between.
   * Includes clip gain, fades and declick ramps.
   */
  points: EnvPoint[]
  edges: EdgeInfo
}

export interface PlanWindow {
  from: number
  to: number
}

/**
 * Timeline times where audio is cut mid-clip (playback start, loop wrap,
 * export range edges). Clips crossing these get a DECLICK ramp there.
 */
export interface Cuts {
  in: number | null
  out: number | null
}

export interface PlanOptions {
  /** Leave out clips on tracks that are muted / not soloed (export). */
  skipSilentTracks?: boolean
}

/** Equal-power fade shape, x in 0..1. */
export function fadeCurve(x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  return Math.sin((x * Math.PI) / 2)
}

/** Effective gain of a track node: its volume, or 0 when muted / not soloed. */
export function trackGainValue(track: Track, tracks: Track[]): number {
  let anySolo = false
  for (const t of tracks) if (t.solo) { anySolo = true; break }
  const audible = anySolo ? track.solo : !track.muted
  return audible ? track.volume : 0
}

export interface EdgeInfo {
  /** Another clip continues this one seamlessly at its start / end (e.g. after a split). */
  joinedIn: boolean
  joinedOut: boolean
}

const q = (x: number) => Math.round(x * 1e5)
const edgeKey = (c: Clip, atEnd: boolean) =>
  atEnd
    ? `${c.trackId}|${c.sourceId}|${q(c.start + c.duration)}|${q(c.offset + c.duration)}`
    : `${c.trackId}|${c.sourceId}|${q(c.start)}|${q(c.offset)}`

/**
 * Hard clip edges get a DECLICK ramp, except where the next clip continues the
 * same audio on the same track (a split): ramping both sides there would dip.
 */
export function computeEdges(clips: Clip[]): Map<string, EdgeInfo> {
  const ends = new Set<string>()
  const starts = new Set<string>()
  for (const c of clips) {
    ends.add(edgeKey(c, true))
    starts.add(edgeKey(c, false))
  }
  const out = new Map<string, EdgeInfo>()
  for (const c of clips) {
    out.set(c.id, { joinedIn: ends.has(edgeKey(c, false)), joinedOut: starts.has(edgeKey(c, true)) })
  }
  return out
}

/** Exact gain of `clip` at timeline time t (no polyline approximation). */
export function clipGainAt(clip: Clip, t: number, edges: EdgeInfo, cuts: Cuts): number {
  const start = clip.start
  const end = clip.start + clip.duration
  if (t < start - EPS || t > end + EPS) return 0
  const local = t - start
  let g = clip.gain
  if (clip.fadeIn > 0 && local < clip.fadeIn) g *= fadeCurve(local / clip.fadeIn)
  if (clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) g *= fadeCurve((clip.duration - local) / clip.fadeOut)
  if (!edges.joinedIn && clip.fadeIn < DECLICK) g *= ramp(local / DECLICK)
  if (!edges.joinedOut && clip.fadeOut < DECLICK) g *= ramp((clip.duration - local) / DECLICK)
  if (cuts.in !== null && cuts.in > start + EPS && cuts.in < end - EPS) {
    if (t < cuts.in) return 0
    g *= ramp((t - cuts.in) / DECLICK)
  }
  if (cuts.out !== null && cuts.out > start + EPS && cuts.out < end - EPS) {
    if (t > cuts.out) return 0
    g *= ramp((cuts.out - t) / DECLICK)
  }
  return g
}

function ramp(x: number) {
  return x <= 0 ? 0 : x >= 1 ? 1 : x
}

/** Times where the envelope bends; between them it is (close to) linear. */
function breakpoints(clip: Clip, edges: EdgeInfo, cuts: Cuts): number[] {
  const s = clip.start
  const e = clip.start + clip.duration
  const ts: number[] = [s, e]
  if (clip.fadeIn > 0) for (let i = 1; i < FADE_SEGMENTS; i++) ts.push(s + (clip.fadeIn * i) / FADE_SEGMENTS)
  if (clip.fadeOut > 0) for (let i = 1; i < FADE_SEGMENTS; i++) ts.push(e - (clip.fadeOut * i) / FADE_SEGMENTS)
  ts.push(s + clip.fadeIn, e - clip.fadeOut)
  if (!edges.joinedIn) ts.push(s + DECLICK)
  if (!edges.joinedOut) ts.push(e - DECLICK)
  if (cuts.in !== null) ts.push(cuts.in, cuts.in + DECLICK)
  if (cuts.out !== null) ts.push(cuts.out - DECLICK, cuts.out)
  const inside = ts.filter((t) => t >= s - EPS && t <= e + EPS).sort((a, b) => a - b)
  const out: number[] = []
  for (const t of inside) if (!out.length || t - out[out.length - 1] > EPS) out.push(t)
  return out
}

/** Linear interpolation over a sorted polyline. */
export function envelopeAt(points: EnvPoint[], t: number): number {
  if (!points.length) return 0
  if (t <= points[0].t) return points[0].v
  for (let i = 1; i < points.length; i++) {
    const b = points[i]
    if (t <= b.t) {
      const a = points[i - 1]
      const span = b.t - a.t
      return span <= EPS ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / span
    }
  }
  return points[points.length - 1].v
}

/** The clip's full gain envelope as a polyline (timeline times). */
export function clipEnvelope(clip: Clip, edges: EdgeInfo, cuts: Cuts): EnvPoint[] {
  return breakpoints(clip, edges, cuts).map((t) => ({ t, v: clipGainAt(clip, t, edges, cuts) }))
}

/**
 * Which clips play inside `win`, from where in their source, with which gain
 * envelope. Pure; the single source of truth for both playback and export.
 */
export function planClips(
  clips: Clip[] | Record<string, Clip>,
  tracks: Track[],
  sources: Record<string, unknown>,
  win: PlanWindow,
  cuts: Cuts,
  opts: PlanOptions = {},
): VoicePlan[] {
  const list = Array.isArray(clips) ? clips : Object.values(clips)
  const trackById = new Map(tracks.map((t) => [t.id, t]))
  const usable = list.filter((c) => {
    const track = trackById.get(c.trackId)
    if (!track || !sources[c.sourceId]) return false
    return !opts.skipSilentTracks || trackGainValue(track, tracks) > 0
  })
  const edges = computeEdges(usable)
  const plans: VoicePlan[] = []
  for (const clip of usable) {
    const start = Math.max(clip.start, win.from)
    const end = Math.min(clip.start + clip.duration, win.to)
    if (end - start <= EPS) continue
    const edge = edges.get(clip.id)!
    const full = clipEnvelope(clip, edge, cuts)
    const points: EnvPoint[] = [{ t: start, v: envelopeAt(full, start) }]
    for (const p of full) if (p.t > start + EPS && p.t < end - EPS) points.push(p)
    points.push({ t: end, v: envelopeAt(full, end) })
    plans.push({ clip, start, end, offset: clip.offset + (start - clip.start), points, edges: edge })
  }
  plans.sort((a, b) => a.start - b.start)
  return plans
}

export interface Voice {
  src: AudioBufferSourceNode
  gain: GainNode
}

/**
 * Create the nodes for one planned voice. `ctxTime` maps timeline time to
 * context time.
 */
export function scheduleVoice(
  ctx: BaseAudioContext,
  plan: VoicePlan,
  buffer: AudioBuffer,
  dest: AudioNode,
  ctxTime: (t: number) => number,
): Voice {
  const src = ctx.createBufferSource()
  src.buffer = buffer
  const gain = ctx.createGain()
  const p = gain.gain
  const pts = plan.points
  p.setValueAtTime(pts[0].v, ctxTime(pts[0].t))
  for (let i = 1; i < pts.length; i++) p.linearRampToValueAtTime(pts[i].v, ctxTime(pts[i].t))
  src.connect(gain)
  gain.connect(dest)
  const offset = Math.min(Math.max(0, plan.offset), Math.max(0, buffer.duration - 1 / buffer.sampleRate))
  src.start(ctxTime(plan.start), offset)
  src.stop(ctxTime(plan.end))
  return { src, gain }
}
