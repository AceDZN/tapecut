import { getProjectDuration, useEditor, type EditorState } from '../store'
import type { ExportOptions, TimeRange } from '../types'
import type { Mp3WorkerIn, Mp3WorkerOut } from './mp3.worker'
import { planClips, scheduleVoice, trackGainValue } from './schedule'
import { encodePcm16, MAX_WAV_DATA_BYTES, wavHeader } from './wav'

const SEGMENT_SECONDS = 30
/** Above this much rendered float audio, render twice (peak pass + encode pass) instead of holding it all. */
const IN_MEMORY_LIMIT_BYTES = 512 * 1024 * 1024
const MAX_EXPORT_SECONDS = 12 * 3600
const NORMALIZE_TARGET = 10 ** (-1 / 20)
/** MP3 encoders overshoot a little; keep headroom so the decoded file doesn't clip. */
const MP3_CEILING = 10 ** (-0.3 / 20)
const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]

type Snapshot = Pick<EditorState, 'clips' | 'tracks' | 'sources' | 'masterVolume'>

const abortError = () => new DOMException('Export cancelled', 'AbortError')

/** An error whose message is meant for the user. */
class ExportError extends Error {}

/** Most common sample rate among the clips that will be heard (44100 if none). */
export function pickSampleRate(rates: number[], format: ExportOptions['format']): number {
  const counts = new Map<number, number>()
  for (const r of rates) counts.set(r, (counts.get(r) ?? 0) + 1)
  let best = 44100
  let bestCount = 0
  for (const [r, n] of counts) if (n > bestCount || (n === bestCount && r > best)) [best, bestCount] = [r, n]
  if (format === 'mp3' && !MP3_RATES.includes(best)) best = best % 11025 === 0 ? 44100 : 48000
  return best
}

/** Gain applied to the rendered mix: normalize to -1 dBFS, or just enough reduction to avoid clipping. */
export function exportScale(peak: number, normalize: boolean, format: ExportOptions['format']): number {
  if (!(peak > 0)) return 1
  if (normalize) return NORMALIZE_TARGET / peak
  const ceiling = format === 'mp3' ? MP3_CEILING : 1
  return peak > ceiling ? ceiling / peak : 1
}

interface Encoder {
  write(left: Float32Array, right: Float32Array): Promise<void>
  finish(): Promise<Blob>
  abort(): void
}

function wavEncoder(sampleRate: number, frames: number, scale: number): Encoder {
  const parts: BlobPart[] = [wavHeader(sampleRate, 2, frames)]
  return {
    async write(left, right) {
      // A Blob per segment lets the browser page big exports out of the JS heap.
      parts.push(new Blob([encodePcm16([left, right], scale)]))
    },
    async finish() {
      return new Blob(parts, { type: 'audio/wav' })
    },
    abort() {
      parts.length = 0
    },
  }
}

function mp3Encoder(sampleRate: number, kbps: number, scale: number): Encoder {
  const worker = new Worker(new URL('./mp3.worker.ts', import.meta.url), { type: 'module' })
  let nextId = 0
  const acks = new Map<number, { resolve: () => void; reject: (e: Error) => void }>()
  let done: { resolve: (b: Blob) => void; reject: (e: Error) => void } | null = null
  let failed: Error | null = null

  const fail = (err: Error) => {
    failed = err
    for (const a of acks.values()) a.reject(err)
    acks.clear()
    done?.reject(err)
    worker.terminate()
  }
  worker.onmessage = (e: MessageEvent<Mp3WorkerOut>) => {
    const msg = e.data
    if (msg.type === 'ack') {
      acks.get(msg.id)?.resolve()
      acks.delete(msg.id)
    } else if (msg.type === 'done') {
      done?.resolve(msg.blob)
      worker.terminate()
    } else {
      console.error('mp3 worker:', msg.message)
      fail(new ExportError('MP3 encoding failed. Try exporting as WAV instead.'))
    }
  }
  worker.onerror = (e) => {
    e.preventDefault()
    fail(new ExportError('MP3 encoding failed. Try exporting as WAV instead.'))
  }
  const send = (msg: Mp3WorkerIn, transfer: Transferable[] = []) => worker.postMessage(msg, transfer)
  send({ type: 'init', sampleRate, kbps, scale })

  return {
    write(left, right) {
      if (failed) return Promise.reject(failed)
      const id = nextId++
      return new Promise<void>((resolve, reject) => {
        acks.set(id, { resolve, reject })
        send({ type: 'chunk', id, left, right }, [left.buffer, right.buffer])
      })
    },
    finish() {
      if (failed) return Promise.reject(failed)
      return new Promise<Blob>((resolve, reject) => {
        done = { resolve, reject }
        send({ type: 'finish' })
      })
    },
    abort() {
      fail(abortError())
    },
  }
}

function friendlyRenderError(err: unknown): Error {
  if (err instanceof ExportError || (err instanceof DOMException && err.name === 'AbortError')) return err
  const name = (err as { name?: string })?.name
  if (name === 'RangeError' || name === 'NotSupportedError' || name === 'QuotaExceededError') {
    return new ExportError('Not enough memory to render this export. Try exporting a shorter range.')
  }
  return new ExportError('Something went wrong while rendering the mix. Please try again.')
}

/**
 * Render one segment of the mix. Uses the same planClips/scheduleVoice as the
 * realtime engine; segments line up sample-exactly because envelopes are a
 * function of timeline time only (cuts are the export range edges, not the segment edges).
 */
async function renderSegment(
  snap: Snapshot,
  range: TimeRange,
  firstFrame: number,
  frames: number,
  rate: number,
): Promise<{ left: Float32Array; right: Float32Array }> {
  const oc = new OfflineAudioContext({ numberOfChannels: 2, length: frames, sampleRate: rate })
  const segStart = range.start + firstFrame / rate
  const segEnd = range.start + (firstFrame + frames) / rate

  const master = oc.createGain()
  master.channelCount = 2
  master.channelCountMode = 'explicit'
  master.channelInterpretation = 'speakers'
  master.gain.value = snap.masterVolume
  master.connect(oc.destination)

  const buses = new Map<string, GainNode>()
  const plans = planClips(
    snap.clips,
    snap.tracks,
    snap.sources,
    { from: segStart, to: segEnd },
    { in: range.start, out: range.end },
    { skipSilentTracks: true },
  )
  for (const plan of plans) {
    const source = snap.sources[plan.clip.sourceId]
    const track = snap.tracks.find((t) => t.id === plan.clip.trackId)
    if (!source || !track) continue
    let bus = buses.get(track.id)
    if (!bus) {
      bus = oc.createGain()
      bus.channelCount = 2
      bus.channelCountMode = 'explicit'
      bus.channelInterpretation = 'speakers'
      bus.gain.value = trackGainValue(track, snap.tracks)
      bus.connect(master)
      buses.set(track.id, bus)
    }
    scheduleVoice(oc, plan, source.buffer, bus, (t) => t - segStart)
  }

  const out = await oc.startRendering()
  // Own copies: transferable to the MP3 worker, and the AudioBuffer can be freed.
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)
  out.copyFromChannel(left, 0)
  out.copyFromChannel(right, 1)
  return { left, right }
}

function peakOf(a: Float32Array, b: Float32Array, current: number): number {
  let m = current
  for (let i = 0; i < a.length; i++) {
    const x = a[i] < 0 ? -a[i] : a[i]
    if (x > m) m = x
    const y = b[i] < 0 ? -b[i] : b[i]
    if (y > m) m = y
  }
  return m
}

export async function exportProject(
  options: ExportOptions,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  if (signal?.aborted) throw abortError()
  const s = useEditor.getState()
  const snap: Snapshot = { clips: s.clips, tracks: s.tracks, sources: s.sources, masterVolume: s.masterVolume }

  const projectEnd = getProjectDuration(s)
  if (projectEnd <= 0) throw new ExportError('Your timeline is empty — add a clip before exporting.')
  const range: TimeRange = options.range
    ? {
        start: Math.max(0, Math.min(options.range.start, options.range.end)),
        end: Math.max(options.range.start, options.range.end),
      }
    : { start: 0, end: projectEnd }
  if (range.end - range.start < 0.01) throw new ExportError('The export range is empty — select a longer range.')
  if (range.end - range.start > MAX_EXPORT_SECONDS) throw new ExportError('That export is too long. Try exporting a shorter range.')

  const audible = planClips(snap.clips, snap.tracks, snap.sources, { from: range.start, to: range.end }, { in: null, out: null }, { skipSilentTracks: true })
  if (!audible.length) {
    throw new ExportError(
      options.range
        ? 'Nothing to export — there is no audible audio in the selected range.'
        : 'Nothing to export — all tracks with clips are muted.',
    )
  }

  const rate = pickSampleRate(
    audible.map((p) => snap.sources[p.clip.sourceId]?.sampleRate ?? 44100),
    options.format,
  )
  const totalFrames = Math.max(1, Math.round((range.end - range.start) * rate))
  if (options.format === 'wav' && totalFrames * 4 > MAX_WAV_DATA_BYTES) {
    throw new ExportError('That export is too long for a WAV file (4 GB limit). Export as MP3, or pick a shorter range.')
  }

  const segFrames = SEGMENT_SECONDS * rate
  const segments: [number, number][] = []
  for (let f = 0; f < totalFrames; f += segFrames) segments.push([f, Math.min(segFrames, totalFrames - f)])

  const inMemory = totalFrames * 2 * 4 <= IN_MEMORY_LIMIT_BYTES
  const encodeShare = options.format === 'mp3' ? 0.55 : 0.12
  let progress = 0
  const report = (p: number) => {
    progress = Math.max(progress, Math.min(1, p))
    onProgress?.(progress)
  }
  report(0)

  let encoder: Encoder | null = null
  const onAbort = () => encoder?.abort()
  signal?.addEventListener('abort', onAbort)
  const check = () => {
    if (signal?.aborted) throw abortError()
  }

  try {
    let peak = 0
    let held: { left: Float32Array; right: Float32Array }[] = []
    // First pass: render, find the peak (and keep the audio when it fits in memory).
    const renderShare = inMemory ? 1 - encodeShare : 0.35
    let done = 0
    for (const [first, n] of segments) {
      check()
      const seg = await renderSegment(snap, range, first, n, rate).catch((e) => {
        throw friendlyRenderError(e)
      })
      peak = peakOf(seg.left, seg.right, peak)
      if (inMemory) held.push(seg)
      done += n
      report((done / totalFrames) * renderShare)
    }
    check()

    const scale = exportScale(peak, options.normalize, options.format)
    encoder = options.format === 'mp3' ? mp3Encoder(rate, options.bitrate, scale) : wavEncoder(rate, totalFrames, scale)

    done = 0
    const base = renderShare
    for (let i = 0; i < segments.length; i++) {
      check()
      const [first, n] = segments[i]
      let seg: { left: Float32Array; right: Float32Array }
      if (inMemory) {
        seg = held[i]
        held[i] = undefined as unknown as (typeof held)[number]
      } else {
        seg = await renderSegment(snap, range, first, n, rate).catch((e) => {
          throw friendlyRenderError(e)
        })
      }
      await encoder.write(seg.left, seg.right)
      done += n
      report(base + (done / totalFrames) * (1 - base) * 0.98)
    }
    held = []
    check()
    const blob = await encoder.finish()
    check()
    report(1)
    return blob
  } catch (err) {
    encoder?.abort()
    if (signal?.aborted) throw abortError()
    if (!(err instanceof ExportError)) console.error(err)
    throw friendlyRenderError(err)
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Revoking right away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
