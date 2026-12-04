import { uid, useEditor } from '../store'
import type { Source } from '../types'
import { getAudioContext } from './context'
import { computePeaksAsync, yieldToMain } from './peaks'

const AUDIO_EXTENSIONS = ['mp3', 'wav', 'wave', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'aif', 'aiff', 'weba', 'caf']
const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv', '3gp']

export const ACCEPTED_EXTENSIONS: string[] = [...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS]
export const ACCEPT_ATTR: string = ['audio/*', 'video/*', ...ACCEPTED_EXTENSIONS.map((e) => `.${e}`)].join(',')

const extOf = (name: string) => /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''

function kindOf(file: { name: string; type: string }): Source['kind'] {
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return VIDEO_EXTENSIONS.includes(extOf(file.name)) ? 'video' : 'audio'
}

function isAcceptable(file: File): boolean {
  return (
    file.type.startsWith('audio/') ||
    file.type.startsWith('video/') ||
    ACCEPTED_EXTENSIONS.includes(extOf(file.name)) ||
    // Unknown type and no extension: let the decoder decide.
    (!file.type && !extOf(file.name))
  )
}

/** An import failure whose message is ready to show to the user. */
export class ImportError extends Error {
  detail?: string
  constructor(message: string, detail?: string) {
    super(message)
    this.name = 'ImportError'
    this.detail = detail
  }
}

function friendlyDecodeError(err: unknown, name: string, kind: Source['kind']): ImportError {
  if (err instanceof ImportError) return err
  const e = err as { name?: string; message?: string } | null
  const msg = `${e?.name ?? ''} ${e?.message ?? ''}`.toLowerCase()
  if (e?.name === 'RangeError' || msg.includes('memory') || msg.includes('allocat')) {
    return new ImportError(
      `${name} is too long to load — your browser ran out of memory.`,
      'Try a shorter file, or trim it before importing.',
    )
  }
  if (e?.name === 'NotReadableError' || e?.name === 'NotFoundError') {
    return new ImportError(`Couldn't read ${name}.`, 'The file may have been moved, deleted or still be downloading.')
  }
  if (kind === 'video') {
    return new ImportError(
      `Couldn't find audio in ${name}.`,
      'The video may have no sound, or use a codec your browser can’t read. Try converting it to MP4 or MP3.',
    )
  }
  return new ImportError(`Couldn't read the audio in ${name}.`, 'Try converting it to MP4 or MP3.')
}

export interface SourceMeta {
  id: string
  name: string
  kind: Source['kind']
  size: number
  addedAt: number
}

/**
 * Decode a file/blob into a Source, reporting stages through the import job
 * `jobId`. Throws ImportError with a user-readable message.
 */
export async function decodeToSource(blob: Blob, meta: SourceMeta, jobId: string): Promise<Source> {
  const { upsertImportJob } = useEditor.getState()
  const job = (stage: 'reading' | 'decoding' | 'analyzing', progress: number | null) =>
    upsertImportJob({ id: jobId, name: meta.name, stage, progress })

  job('reading', null)
  let bytes: ArrayBuffer
  try {
    bytes = await blob.arrayBuffer()
  } catch (err) {
    throw friendlyDecodeError(err, meta.name, meta.kind)
  }
  if (bytes.byteLength === 0) throw new ImportError(`${meta.name} is empty.`)

  job('decoding', null)
  let buffer: AudioBuffer
  try {
    // decodeAudioData also pulls the audio track out of mp4/mov/webm in Chromium.
    buffer = await getAudioContext().decodeAudioData(bytes)
  } catch (err) {
    throw friendlyDecodeError(err, meta.name, meta.kind)
  }
  if (buffer.length === 0 || buffer.numberOfChannels === 0) {
    throw new ImportError(`${meta.name} has no audio.`, meta.kind === 'video' ? 'The video seems to be silent.' : undefined)
  }

  job('analyzing', 0)
  await yieldToMain()
  const channels: Float32Array[] = []
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c))
  let lastReport = 0
  const peaks = await computePeaksAsync(channels, (p) => {
    // Throttle store writes; every write re-renders the import list.
    if (p - lastReport >= 0.05 || p === 1) {
      lastReport = p
      job('analyzing', p)
    }
  })

  return {
    id: meta.id,
    name: meta.name,
    kind: meta.kind,
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    buffer,
    peaks,
    file: blob,
    size: meta.size,
    addedAt: meta.addedAt,
  }
}

// One import at a time across calls: decoding is the memory peak.
let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task)
  queue = run.catch(() => {})
  return run
}

export function importFiles(files: File[] | FileList): Promise<Source[]> {
  const list = Array.from(files ?? [])
  return enqueue(() => importSequential(list)).catch(() => [])
}

export type ImportOutcome =
  | { ok: true; source: Source; existing: boolean }
  | { ok: false; error: ImportError }

/**
 * Import one file under an existing import job (its row keeps its place in
 * the Library), without toasting: the caller reports the outcome. Always
 * removes the job when done. Never throws.
 */
export function importFileAsJob(file: File, jobId: string): Promise<ImportOutcome> {
  const store = useEditor.getState
  return enqueue(async (): Promise<ImportOutcome> => {
    try {
      const existing = Object.values(store().sources).find((s) => s.name === file.name && s.size === file.size)
      if (existing) return { ok: true, source: existing, existing: true }
      const source = await decodeToSource(
        file,
        { id: uid(), name: file.name, kind: kindOf(file), size: file.size, addedAt: Date.now() },
        jobId,
      )
      store().addSource(source)
      return { ok: true, source, existing: false }
    } catch (err) {
      return { ok: false, error: friendlyDecodeError(err, file.name, kindOf(file)) }
    } finally {
      store().removeImportJob(jobId)
    }
  }).catch((err: unknown) => ({ ok: false, error: friendlyDecodeError(err, file.name, kindOf(file)) }))
}

async function importSequential(files: File[]): Promise<Source[]> {
  if (!files.length) return []
  const store = useEditor.getState
  const pending = files.map((file) => ({ file, jobId: uid() }))
  for (const { file, jobId } of pending) {
    if (isAcceptable(file)) {
      store().upsertImportJob({ id: jobId, name: file.name, stage: 'reading', progress: null })
    }
  }

  const imported: Source[] = []
  let failures = 0
  for (const { file, jobId } of pending) {
    if (!isAcceptable(file)) {
      failures++
      store().toast(`${file.name} isn't an audio or video file.`, 'error', `Supported: ${ACCEPTED_EXTENSIONS.join(', ')}`)
      continue
    }
    const existing = Object.values(store().sources).find((s) => s.name === file.name && s.size === file.size)
    if (existing) {
      store().removeImportJob(jobId)
      store().setActiveSource(existing.id)
      store().toast(`${file.name} is already in your library.`, 'info')
      continue
    }
    try {
      const source = await decodeToSource(
        file,
        { id: uid(), name: file.name, kind: kindOf(file), size: file.size, addedAt: Date.now() },
        jobId,
      )
      store().addSource(source)
      store().setActiveSource(source.id)
      imported.push(source)
    } catch (err) {
      failures++
      const e = friendlyDecodeError(err, file.name, kindOf(file))
      store().toast(e.message, 'error', e.detail)
    } finally {
      store().removeImportJob(jobId)
    }
  }

  if (imported.length) {
    const msg = imported.length === 1 ? `Imported ${imported[0].name}` : `Imported ${imported.length} files`
    store().toast(msg, 'success', failures ? `${failures} couldn't be imported` : undefined)
  }
  return imported
}
