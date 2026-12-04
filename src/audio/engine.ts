import { getProjectDuration, useEditor, type EditorState } from '../store'
import type { TimeRange, Track } from '../types'
import { getAudioContext, resumeAudioContext } from './context'
import type { Engine, Levels } from './index'
import { DECLICK, envelopeAt, planClips, scheduleVoice, trackGainValue, type EdgeInfo, type VoicePlan } from './schedule'

/** Scheduling lead: how far ahead of ctx.currentTime new audio starts. */
const LEAD = 0.02
/** Loop passes are scheduled this far ahead, so a throttled timer can't make a wrap late. */
const LOOKAHEAD = 1.5
const TICK_MS = 50
/** Time constant for volume / mute / solo changes (~15 ms to settle). */
const PARAM_TAU = 0.005
const PREVIEW_FADE = 0.006
const FFT_SIZE = 1024

const ZERO: Levels = Object.freeze({ left: 0, right: 0 }) as Levels

interface Bus {
  gain: GainNode
  left: AnalyserNode
  right: AnalyserNode
  target: number
}

/** A contiguous stretch of timeline [a, b) that plays from context time c. */
interface Pass {
  a: number
  b: number
  c: number
  scheduled: boolean
}

interface LiveVoice {
  plan: VoicePlan
  pass: Pass
  src: AudioBufferSourceNode
  gain: GainNode
  ctxStart: number
  ctxEnd: number
}

interface Preview {
  sourceId: string
  src: AudioBufferSourceNode
  gain: GainNode
  start: number
  end: number
  loop: boolean
  c0: number
}

const store = useEditor.getState

let ctx: AudioContext | null = null
let master: Bus | null = null
const buses = new Map<string, Bus>()
const scratch = new Float32Array(FFT_SIZE)

let playing = false
let startedFrom = 0
let passes: Pass[] = []
let voices: LiveVoice[] = []
let tickTimer: ReturnType<typeof setInterval> | null = null
let resyncPending = false
let rebuildPasses = false
let preview: Preview | null = null
const previewListeners = new Set<() => void>()
/** True while the engine itself writes to the store, so its own writes aren't treated as external commands. */
let writing = false

// ------------------------------------------------------------------ graph

function makeBus(c: AudioContext, dest: AudioNode, value: number): Bus {
  const gain = c.createGain()
  // Up-mix mono clips to L=R here so meters (and export) see both channels.
  gain.channelCount = 2
  gain.channelCountMode = 'explicit'
  gain.channelInterpretation = 'speakers'
  gain.gain.value = value
  const split = c.createChannelSplitter(2)
  const left = c.createAnalyser()
  const right = c.createAnalyser()
  left.fftSize = right.fftSize = FFT_SIZE
  gain.connect(dest)
  gain.connect(split)
  split.connect(left, 0)
  split.connect(right, 1)
  return { gain, left, right, target: value }
}

function ensureGraph(): AudioContext {
  if (ctx && master) return ctx
  ctx = getAudioContext()
  master = makeBus(ctx, ctx.destination, store().masterVolume)
  syncBuses(store().tracks)
  subscribe()
  return ctx
}

function syncBuses(tracks: Track[]) {
  if (!ctx || !master) return
  const now = ctx.currentTime
  const seen = new Set<string>()
  for (const t of tracks) {
    seen.add(t.id)
    const target = trackGainValue(t, tracks)
    const bus = buses.get(t.id)
    if (!bus) buses.set(t.id, makeBus(ctx, master.gain, target))
    else if (bus.target !== target) {
      bus.gain.gain.setTargetAtTime(target, now, PARAM_TAU)
      bus.target = target
    }
  }
  for (const [id, bus] of buses) {
    if (seen.has(id)) continue
    buses.delete(id)
    bus.gain.gain.setTargetAtTime(0, now, PARAM_TAU)
    setTimeout(() => bus.gain.disconnect(), 150)
  }
}

// ------------------------------------------------------------ time mapping

function effectiveLoop(s: EditorState = store()): TimeRange | null {
  return s.loopEnabled && s.loop && s.loop.end - s.loop.start > 0.005 ? s.loop : null
}

/** First pass from timeline time `a`: ends at the loop end if `a` is before it. */
function firstPass(a: number, c: number): Pass {
  const loop = effectiveLoop()
  return { a, b: loop && a < loop.end - 1e-6 ? loop.end : Infinity, c, scheduled: false }
}

function passEndCtx(p: Pass) {
  return p.c + (p.b - p.a)
}

/** Timeline position for a context time, per the pass schedule. */
function timelineAt(ctxTime: number): number {
  if (!passes.length) return store().playhead
  let p = passes[0]
  for (let i = passes.length - 1; i >= 0; i--) {
    if (passes[i].c <= ctxTime) {
      p = passes[i]
      break
    }
  }
  const t = p.a + Math.max(0, ctxTime - p.c)
  return Math.min(t, p.b)
}

/** Context time of what is coming out of the speakers right now (smooth, latency-compensated). */
function heardCtxTime(c: AudioContext): number {
  if (c.state === 'running' && typeof c.getOutputTimestamp === 'function') {
    const ts = c.getOutputTimestamp()
    if (ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0) {
      const t = ts.contextTime + (performance.now() - ts.performanceTime) / 1000
      return Math.max(0, Math.min(t, c.currentTime))
    }
  }
  return c.currentTime
}

// ------------------------------------------------------------- scheduling

function planPass(pass: Pass, from: number): VoicePlan[] {
  const s = store()
  return planClips(s.clips, s.tracks, s.sources, { from, to: pass.b }, { in: from, out: Number.isFinite(pass.b) ? pass.b : null })
}

/** Create voices for `plans` in `pass`, skipping clips that already have a valid voice. */
function schedulePlans(pass: Pass, plans: VoicePlan[], keep?: Map<string, LiveVoice>) {
  if (!ctx) return
  const sources = store().sources
  const toCtx = (t: number) => pass.c + (t - pass.a)
  for (const plan of plans) {
    if (keep?.has(plan.clip.id)) continue
    const bus = buses.get(plan.clip.trackId)
    const source = sources[plan.clip.sourceId]
    if (!bus || !source) continue
    const v = scheduleVoice(ctx, plan, source.buffer, bus.gain, toCtx)
    v.src.onended = () => v.gain.disconnect()
    voices.push({ plan, pass, ...v, ctxStart: toCtx(plan.start), ctxEnd: toCtx(plan.end) })
  }
  pass.scheduled = true
}

/** Fade a voice out from context time t0 (crossfade partner of a rescheduled voice). */
function fadeOutVoice(v: LiveVoice, t0: number) {
  if (v.ctxStart >= t0) {
    // Not started yet: it never needs to sound.
    v.gain.disconnect()
    try {
      v.src.stop()
    } catch {
      /* already stopped */
    }
    return
  }
  if (v.ctxEnd <= t0) return
  const tl = v.pass.a + (t0 - v.pass.c)
  const value = envelopeAt(v.plan.points, tl)
  const g = v.gain.gain
  g.cancelScheduledValues(t0)
  // A ramp (not a set) keeps the curve continuous between the last kept event and t0.
  g.linearRampToValueAtTime(value, t0)
  g.linearRampToValueAtTime(0, t0 + DECLICK)
  try {
    v.src.stop(t0 + DECLICK + 0.002)
  } catch {
    /* already stopped */
  }
}

function sameEdges(a: EdgeInfo, b: EdgeInfo) {
  return a.joinedIn === b.joinedIn && a.joinedOut === b.joinedOut
}

/** Extend loop passes up to the lookahead horizon and drop finished voices. */
function scheduleAhead() {
  if (!ctx || !playing) return
  for (const p of passes) if (!p.scheduled) schedulePlans(p, planPass(p, p.a))
  const horizon = ctx.currentTime + LOOKAHEAD
  const loop = effectiveLoop()
  let last = passes[passes.length - 1]
  let guard = 0
  while (loop && last && Number.isFinite(last.b) && passEndCtx(last) < horizon && guard++ < 500) {
    const next: Pass = { a: loop.start, b: loop.end, c: passEndCtx(last), scheduled: false }
    passes.push(next)
    schedulePlans(next, planPass(next, next.a))
    last = next
  }
  const now = ctx.currentTime
  voices = voices.filter((v) => v.ctxEnd > now - 0.1)
  // getTime() maps the *heard* time, which trails currentTime by the output
  // latency, so keep the passes it may still land in.
  const keepFrom = now - 1
  let firstLive = 0
  for (let i = 0; i < passes.length; i++) if (passes[i].c <= keepFrom) firstLive = i
  if (firstLive > 0) passes = passes.slice(firstLive)
}

/**
 * Re-plan after an edit. Voices whose clip and envelope are unchanged keep
 * playing untouched; changed ones crossfade (DECLICK) into their new version.
 */
function resync() {
  resyncPending = false
  if (!ctx || !playing) return
  const t0 = ctx.currentTime + LEAD
  const T = timelineAt(t0)

  if (rebuildPasses) {
    rebuildPasses = false
    for (const v of voices) fadeOutVoice(v, t0)
    voices = []
    const cur = passes.find((p, i) => p.c <= t0 && (i === passes.length - 1 || passes[i + 1].c > t0))
    const kept = cur ? [{ ...cur, b: T, scheduled: true }] : []
    passes = [...kept, firstPass(T, t0)]
    scheduleAhead()
    return
  }

  const s = store()
  const live: LiveVoice[] = []
  for (const pass of passes) {
    if (passEndCtx(pass) <= t0 || !pass.scheduled) continue
    const from = pass.c < t0 ? pass.a + (t0 - pass.c) : pass.a
    const plans = planPass(pass, from)
    const byClip = new Map(plans.map((p) => [p.clip.id, p]))
    const keep = new Map<string, LiveVoice>()
    for (const v of voices) {
      if (v.pass !== pass) continue
      const np = byClip.get(v.plan.clip.id)
      const valid =
        np &&
        np.clip === v.plan.clip &&
        Math.abs(np.end - v.plan.end) < 1e-9 &&
        sameEdges(np.edges, v.plan.edges) &&
        buses.has(np.clip.trackId) &&
        s.sources[np.clip.sourceId]?.buffer === v.src.buffer
      if (valid && !keep.has(np.clip.id)) keep.set(np.clip.id, v)
      else fadeOutVoice(v, t0)
    }
    live.push(...keep.values())
    const before = voices.length
    schedulePlans(pass, plans, keep)
    // schedulePlans appended new voices; collect them.
    live.push(...voices.slice(before))
  }
  voices = live
}

function requestResync(rebuild = false) {
  if (!playing) return
  rebuildPasses ||= rebuild
  if (resyncPending) return
  resyncPending = true
  // rAF coalesces drag updates to one re-plan per frame; the timeout covers hidden tabs.
  let done = false
  const run = () => {
    if (done) return
    done = true
    resync()
  }
  requestAnimationFrame(run)
  setTimeout(run, 100)
}

/** Silence everything currently scheduled, click-free. */
function haltVoices() {
  if (!ctx) return
  const t0 = ctx.currentTime + 0.005
  for (const v of voices) fadeOutVoice(v, t0)
  voices = []
  passes = []
  resyncPending = false
  rebuildPasses = false
}

function startTick() {
  if (tickTimer === null) tickTimer = setInterval(tick, TICK_MS)
}

function stopTick() {
  if (tickTimer !== null) clearInterval(tickTimer)
  tickTimer = null
}

function tick() {
  if (!playing || !ctx) return stopTick()
  scheduleAhead()
  const last = passes[passes.length - 1]
  if (last && Number.isFinite(last.b)) return // looping: never ends
  const end = getProjectDuration()
  if (engine.getTime() >= end) {
    playing = false
    stopTick()
    haltVoices()
    write({ isPlaying: false, playhead: end })
  }
}

function write(patch: Partial<Pick<EditorState, 'isPlaying' | 'playhead'>>) {
  writing = true
  try {
    useEditor.setState(patch)
  } finally {
    writing = false
  }
}

/** Begin (or restart) playback at timeline time t. */
function startAt(t: number) {
  const c = ensureGraph()
  if (playing) haltVoices()
  playing = true
  startedFrom = t
  passes = [firstPass(t, c.currentTime + LEAD)]
  voices = []
  scheduleAhead()
  startTick()
}

// --------------------------------------------------------------- preview

function notifyPreview() {
  for (const cb of previewListeners) {
    try {
      cb()
    } catch (err) {
      console.error(err)
    }
  }
}

function silencePreview() {
  if (!preview || !ctx) return
  const p = preview
  preview = null
  const t0 = ctx.currentTime
  p.src.onended = null
  p.gain.gain.cancelScheduledValues(t0)
  p.gain.gain.setTargetAtTime(0, t0, PREVIEW_FADE / 3)
  try {
    p.src.stop(t0 + PREVIEW_FADE * 2)
  } catch {
    /* already stopped */
  }
  setTimeout(() => p.gain.disconnect(), 100)
}

// ---------------------------------------------------------- store bridge

let subscribed = false

function subscribe() {
  if (subscribed) return
  subscribed = true
  useEditor.subscribe((s) => s.tracks, syncBuses)
  useEditor.subscribe(
    (s) => s.masterVolume,
    (v) => {
      if (ctx && master) {
        master.gain.gain.setTargetAtTime(v, ctx.currentTime, PARAM_TAU)
        master.target = v
      }
    },
  )
  useEditor.subscribe((s) => s.clips, () => requestResync())
  useEditor.subscribe(
    (s) => s.sources,
    (sources) => {
      if (preview && !sources[preview.sourceId]) engine.stopPreview()
      requestResync()
    },
  )
  useEditor.subscribe(
    (s) => effectiveLoop(s),
    () => requestResync(true),
    { equalityFn: (a, b) => a === b || (!!a && !!b && a.start === b.start && a.end === b.end) },
  )
  // External transport commands (e.g. resetProject, or UI calling setPlaying/setPlayhead directly).
  useEditor.subscribe(
    (s) => s.isPlaying,
    (isPlaying) => {
      if (writing || isPlaying === playing) return
      queueMicrotask(() => {
        if (isPlaying && !playing) engine.play()
        else if (!isPlaying && playing) {
          playing = false
          stopTick()
          haltVoices()
        }
      })
    },
  )
  useEditor.subscribe(
    (s) => s.playhead,
    (t) => {
      if (writing || !playing) return
      queueMicrotask(() => {
        if (playing) engine.seek(t)
      })
    },
  )
}

// ------------------------------------------------------------- the engine

function levelsOf(bus: Bus): Levels {
  return { left: peakOf(bus.left), right: peakOf(bus.right) }
}

function peakOf(an: AnalyserNode): number {
  an.getFloatTimeDomainData(scratch)
  let m = 0
  for (let i = 0; i < scratch.length; i++) {
    const v = scratch[i] < 0 ? -scratch[i] : scratch[i]
    if (v > m) m = v
  }
  return m
}

export const engine: Engine = {
  play(from) {
    // Already playing and no new position: keep going rather than jump back to the start point.
    if (playing && from === undefined) return
    const s = store()
    if (preview) engine.stopPreview()
    resumeAudioContext()
    const end = getProjectDuration(s)
    if (end <= 0) return
    let t = Math.max(0, from ?? s.playhead)
    const loop = effectiveLoop(s)
    if (t >= end - 1e-3 && !(loop && t < loop.end)) t = 0
    startAt(t)
    write({ isPlaying: true, playhead: t })
  },

  pause() {
    if (!playing) return
    const t = engine.getTime()
    playing = false
    stopTick()
    haltVoices()
    write({ isPlaying: false, playhead: t })
  },

  stop() {
    if (preview) engine.stopPreview()
    if (!playing) return
    playing = false
    stopTick()
    haltVoices()
    write({ isPlaying: false, playhead: startedFrom })
  },

  toggle() {
    if (playing) engine.pause()
    else engine.play()
  },

  seek(t) {
    const target = Math.max(0, Number.isFinite(t) ? t : 0)
    if (playing) {
      resumeAudioContext()
      startAt(target)
    }
    write({ playhead: target })
  },

  getTime() {
    if (!playing || !ctx) return store().playhead
    return timelineAt(heardCtxTime(ctx))
  },

  previewSource(sourceId, range, opts) {
    const source = store().sources[sourceId]
    if (!source) return
    if (playing) engine.pause()
    const c = ensureGraph()
    resumeAudioContext()
    silencePreview()

    const dur = source.buffer.duration
    let start = Math.min(Math.max(0, range?.start ?? 0), dur)
    let end = Math.min(Math.max(start, range?.end ?? dur), dur)
    // A click without a drag auditions from that point to the end.
    if (end - start < 0.01) end = dur
    if (end - start < 0.01) start = 0
    const len = end - start
    const loop = !!opts?.loop

    const src = c.createBufferSource()
    src.buffer = source.buffer
    const gain = c.createGain()
    src.connect(gain)
    gain.connect(master!.gain)
    const t0 = c.currentTime + 0.01
    const fade = Math.min(PREVIEW_FADE, len / 4)
    const g = gain.gain
    g.setValueAtTime(0, t0)
    g.linearRampToValueAtTime(1, t0 + fade)
    if (loop) {
      src.loop = true
      src.loopStart = start
      src.loopEnd = end
      src.start(t0, start)
    } else {
      g.setValueAtTime(1, t0 + len - fade)
      g.linearRampToValueAtTime(0, t0 + len)
      src.start(t0, start)
      src.stop(t0 + len)
    }
    const p: Preview = { sourceId, src, gain, start, end, loop, c0: t0 }
    src.onended = () => {
      if (preview !== p) return
      preview = null
      gain.disconnect()
      notifyPreview()
    }
    preview = p
    notifyPreview()
  },

  stopPreview() {
    if (!preview) return
    silencePreview()
    notifyPreview()
  },

  getPreviewTime() {
    if (!preview || !ctx) return null
    const el = Math.max(0, heardCtxTime(ctx) - preview.c0)
    const len = preview.end - preview.start
    if (preview.loop && len > 0) return preview.start + (el % len)
    return Math.min(preview.end, preview.start + el)
  },

  getPreviewSourceId() {
    return preview?.sourceId ?? null
  },

  onPreviewChange(cb) {
    previewListeners.add(cb)
    return () => {
      previewListeners.delete(cb)
    }
  },

  getMasterLevels() {
    if (!master || (!playing && !preview)) return ZERO
    return levelsOf(master)
  },

  getTrackLevels(trackId) {
    if (!playing) return ZERO
    const bus = buses.get(trackId)
    return bus ? levelsOf(bus) : ZERO
  },
}
