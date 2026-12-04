import { engine, importFileAsJob } from '../../audio'
import { useEditor, uid } from '../../store'
import type { ImportJob, Source } from '../../types'
import { formatTime } from '../../lib/time'
import {
  checkLink,
  displayFilename,
  fileUrl,
  isBotRefusal,
  MAX_LINK_TRACKS,
  stageForTrack,
  YOUTUBE_HINT,
  type LinkDownload,
  type LinkError,
  type LinkErrorCode,
  type LinkStatus,
  type LinkTrack,
  type Site,
} from '../../lib/linkImport'

/**
 * Import-from-link controller. Lives at module level so an import keeps going
 * after the dialog closes; progress is shown through the editor's import jobs
 * (one Library row per track) and the outcome through toasts.
 */

const API = '/api/link-import'
const POLL_MS = 1500
const MAX_BACKOFF_MS = 20_000
/** Consecutive failed polls (network loss, 5xx) before giving up: ~1 minute with backoff. */
const MAX_POLL_FAILURES = 6
/** Long sets can encode for minutes, so only give up when nothing has moved for this long. */
const STALL_MS = 5 * 60_000
const PROGRESS_STEP = 0.01

// ------------------------------------------------------------------ API

export class LinkApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: LinkErrorCode,
    message: string,
  ) {
    super(message)
  }
}

const UNREACHABLE = 'The import service didn’t respond. Try again in a moment.'

async function readError(res: Response): Promise<LinkApiError> {
  try {
    const body = (await res.json()) as Partial<LinkError>
    if (typeof body.error === 'string' && body.code) return new LinkApiError(res.status, body.code, body.error)
  } catch {
    /* not our JSON */
  }
  return new LinkApiError(res.status, 'upstream', 'The import service had a problem. Try again in a moment.')
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { cache: 'no-store', ...init })
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err
    throw new LinkApiError(0, 'unreachable', UNREACHABLE)
  }
  if (!res.ok) throw await readError(res)
  return (await res.json()) as T
}

let statusCache: LinkStatus | null = null
const statusListeners = new Set<() => void>()

export const cachedLinkStatus = () => statusCache

export function subscribeLinkStatus(cb: () => void) {
  statusListeners.add(cb)
  return () => statusListeners.delete(cb)
}

/** Whether link import is set up and allowed for this user. Null when the server can't be reached. */
export async function fetchLinkStatus(): Promise<LinkStatus | null> {
  try {
    const next = await api<LinkStatus>(API)
    const changed = JSON.stringify(next) !== JSON.stringify(statusCache)
    statusCache = next
    if (changed) statusListeners.forEach((cb) => cb())
  } catch {
    /* keep the last answer */
  }
  return statusCache
}

// ------------------------------------------------------------------ runs

type TrackPhase = 'remote' | 'fetching' | 'importing' | 'imported' | 'failed' | 'canceled'

interface TrackRun {
  id: string
  jobId: string
  title: string
  filename: string | null
  filesize: number | null
  phase: TrackPhase
  error?: string
  abort?: AbortController
  source?: Source
  existing?: boolean
}

interface Run {
  site: Site
  downloadId: string | null
  title: string
  kind: LinkDownload['kind']
  skipped: number
  addToTimeline: boolean
  placeholderJobId: string
  tracks: Map<string, TrackRun>
  /** Last download-level status from the service ('active' until it says otherwise). */
  upstreamActive: boolean
  canceled: boolean
  finished: boolean
  detached: boolean
  timer: ReturnType<typeof setTimeout> | null
  pollFailures: number
  signature: string
  lastChange: number
}

const runs = new Set<Run>()
/** Library job id → what a cancel on that row stops. */
const jobs = new Map<string, { run: Run; trackId: string | null }>()

const store = useEditor.getState

function setJob(job: ImportJob) {
  store().upsertImportJob(job)
}

function dropJob(jobId: string) {
  jobs.delete(jobId)
  store().removeImportJob(jobId)
}

export type StartResult =
  | { ok: true; download: LinkDownload }
  | { ok: false; code: LinkErrorCode | 'invalid' | 'canceled'; error: string; hint?: string }

export interface LinkImportHandle {
  /** Settles once the service has accepted (or refused) the link. */
  result: Promise<StartResult>
  /** The caller stopped listening (dialog closed): report a refusal as a toast instead. */
  detach: () => void
}

function hintFor(site: Site, message: string): string | undefined {
  return site.id === 'youtube' && isBotRefusal(message) ? YOUTUBE_HINT : undefined
}

/** Start importing a link. Never throws; failures come back in `result`. */
export function startLinkImport(url: string, opts: { addToTimeline: boolean }): LinkImportHandle {
  const check = checkLink(url)
  if (!check.ok) {
    const error =
      check.reason === 'unsupported' ? 'That link isn’t from SoundCloud, YouTube, X or Facebook.' : 'That doesn’t look like a link.'
    return { result: Promise.resolve({ ok: false, code: 'invalid', error }), detach: () => {} }
  }

  const run: Run = {
    site: check.site,
    downloadId: null,
    title: `${check.site.name} link`,
    kind: 'track',
    skipped: 0,
    addToTimeline: opts.addToTimeline,
    placeholderJobId: uid(),
    tracks: new Map(),
    upstreamActive: true,
    canceled: false,
    finished: false,
    detached: false,
    timer: null,
    pollFailures: 0,
    signature: '',
    lastChange: Date.now(),
  }
  runs.add(run)
  jobs.set(run.placeholderJobId, { run, trackId: null })
  setJob({ id: run.placeholderJobId, name: run.title, stage: 'resolving', progress: null, cancelable: true })

  const result = (async (): Promise<StartResult> => {
    let download: LinkDownload
    try {
      download = await api<LinkDownload>(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: check.url }),
      })
    } catch (err) {
      const e = err instanceof LinkApiError ? err : new LinkApiError(0, 'unreachable', UNREACHABLE)
      const canceled = run.canceled
      endRun(run)
      dropJob(run.placeholderJobId)
      if (canceled) return { ok: false, code: 'canceled', error: '' }
      const hint = hintFor(run.site, e.message)
      if (run.detached) store().toast(`Couldn’t import that ${run.site.name} link`, 'error', hint ? `${e.message} ${hint}` : e.message)
      return { ok: false, code: e.code, error: e.message, hint }
    }

    if (run.canceled) {
      // Canceled while the service was reading the link: stop it there too.
      void cancelRemote(download.id)
      endRun(run)
      dropJob(run.placeholderJobId)
      return { ok: false, code: 'canceled', error: '' }
    }

    run.downloadId = download.id
    run.title = download.title
    run.kind = download.kind
    run.skipped = download.skipped
    jobs.delete(run.placeholderJobId)
    download.tracks.forEach((t, i) => {
      // The first track inherits the placeholder row, so it never flickers.
      const jobId = i === 0 ? run.placeholderJobId : uid()
      run.tracks.set(t.id, { id: t.id, jobId, title: t.title, filename: t.filename, filesize: t.filesize, phase: 'remote' })
      jobs.set(jobId, { run, trackId: t.id })
    })
    if (!run.tracks.size) {
      endRun(run)
      dropJob(run.placeholderJobId)
      void cancelRemote(download.id)
      return { ok: false, code: 'refused', error: 'There’s nothing to import at that link.' }
    }

    if (download.kind === 'playlist') {
      const n = run.tracks.size
      store().toast(
        `Importing ${n} ${n === 1 ? 'track' : 'tracks'} from “${download.title}”`,
        'info',
        run.skipped
          ? `Only the first ${MAX_LINK_TRACKS} of ${n + run.skipped}: the rest were skipped.`
          : run.addToTimeline
            ? 'Playlists go to your media library, not the timeline.'
            : undefined,
      )
    }

    applyDownload(run, download)
    if (!run.finished) schedulePoll(run, POLL_MS)
    return { ok: true, download }
  })()

  return {
    result,
    detach: () => {
      run.detached = true
    },
  }
}

/** Cancel button on a Library row. */
export function cancelLinkJob(jobId: string) {
  const ref = jobs.get(jobId)
  if (!ref) return
  const { run, trackId } = ref
  if (trackId === null) {
    // Still waiting for the service to accept the link; the start flow cleans up.
    run.canceled = true
    dropJob(jobId)
    return
  }
  const tr = run.tracks.get(trackId)
  if (!tr || (tr.phase !== 'remote' && tr.phase !== 'fetching')) return
  tr.abort?.abort()
  tr.phase = 'canceled'
  dropJob(tr.jobId)
  settle(run)
}

/** Stop every running link import (New project). */
export function cancelAllLinkImports() {
  for (const run of [...runs]) {
    run.canceled = true
    for (const tr of run.tracks.values()) {
      tr.abort?.abort()
      if (tr.phase === 'remote' || tr.phase === 'fetching') tr.phase = 'canceled'
      dropJob(tr.jobId)
    }
    dropJob(run.placeholderJobId)
    if (run.downloadId && run.upstreamActive) void cancelRemote(run.downloadId)
    endRun(run)
  }
}

export const hasActiveLinkImports = () => runs.size > 0

// --------------------------------------------------------------- polling

function endRun(run: Run) {
  run.finished = true
  if (run.timer) clearTimeout(run.timer)
  run.timer = null
  runs.delete(run)
}

function cancelRemote(id: string): Promise<void> {
  return api(`${API}/${id}`, { method: 'DELETE' }).then(
    () => {},
    () => {},
  )
}

function schedulePoll(run: Run, delay: number) {
  if (run.timer) clearTimeout(run.timer)
  run.timer = setTimeout(() => void poll(run), delay)
}

const remoteTracks = (run: Run) => [...run.tracks.values()].filter((t) => t.phase === 'remote')

async function poll(run: Run) {
  run.timer = null
  if (run.finished || run.canceled || !run.downloadId) return
  if (!remoteTracks(run).length) return settle(run)

  let download: LinkDownload
  try {
    download = await api<LinkDownload>(`${API}/${run.downloadId}`)
  } catch (err) {
    if (run.finished || run.canceled) return
    const e = err instanceof LinkApiError ? err : new LinkApiError(0, 'unreachable', UNREACHABLE)
    const transient = e.code === 'unreachable' || e.code === 'upstream'
    if (!transient) {
      run.upstreamActive = false
      return failRemote(run, e.message)
    }
    run.pollFailures++
    if (run.pollFailures >= MAX_POLL_FAILURES) {
      return failRemote(run, 'Lost touch with the import service. Check your connection and try the link again.')
    }
    return schedulePoll(run, Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** run.pollFailures))
  }
  if (run.finished || run.canceled) return
  run.pollFailures = 0
  applyDownload(run, download)
  if (run.finished) return

  if (remoteTracks(run).length && Date.now() - run.lastChange > STALL_MS) {
    void cancelRemote(run.downloadId)
    run.upstreamActive = false
    return failRemote(run, 'The import stopped making progress. Try the link again later.')
  }
  if (remoteTracks(run).length) schedulePoll(run, POLL_MS)
}

function applyDownload(run: Run, d: LinkDownload) {
  run.title = d.title || run.title
  run.upstreamActive = d.status === 'active'

  const remote = d.tracks.filter((t) => run.tracks.get(t.id)?.phase === 'remote')
  const signature = remote.map((t) => `${t.status}:${t.percent ?? '-'}`).join('|')
  if (signature !== run.signature) {
    run.signature = signature
    run.lastChange = Date.now()
  }

  for (const t of remote) {
    const tr = run.tracks.get(t.id)!
    // Set titles arrive as placeholders and are replaced while resolving.
    tr.title = t.title
    tr.filename = t.filename
    tr.filesize = t.filesize
    const stage = stageForTrack(t)
    if (stage) {
      setJob({ id: tr.jobId, name: tr.title, ...stage, cancelable: true })
    } else if (t.status === 'done') {
      tr.phase = 'fetching'
      void fetchTrack(run, tr)
    } else {
      tr.phase = t.status === 'canceled' ? 'canceled' : 'failed'
      tr.error = trackError(t)
      dropJob(tr.jobId)
    }
  }
  settle(run)
}

function trackError(t: LinkTrack): string {
  if (t.status === 'canceled') return 'The import was canceled.'
  return t.error ?? 'The import service couldn’t save this track.'
}

function failRemote(run: Run, message: string) {
  for (const tr of run.tracks.values()) {
    if (tr.phase !== 'remote') continue
    tr.phase = 'failed'
    tr.error = message
    dropJob(tr.jobId)
  }
  settle(run)
}

// ---------------------------------------------------------------- files

async function fetchTrack(run: Run, tr: TrackRun) {
  const abort = new AbortController()
  tr.abort = abort
  const name = tr.title
  setJob({ id: tr.jobId, name, stage: 'fetching', progress: tr.filesize ? 0 : null, cancelable: true })

  let blob: Blob
  try {
    const res = await fetch(fileUrl(tr.id), { signal: abort.signal, cache: 'no-store' })
    if (!res.ok || !res.body) throw await readError(res)
    const type = res.headers.get('Content-Type')?.split(';')[0]?.trim() || 'audio/mpeg'
    const total =
      Number(res.headers.get('Content-Length')) || Number(res.headers.get('X-File-Size')) || tr.filesize || 0
    const reader = res.body.getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let received = 0
    let shown = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value as Uint8Array<ArrayBuffer>)
      received += value.byteLength
      if (total) {
        const p = Math.min(1, received / total)
        // Throttle store writes; every write re-renders the import list.
        if (p - shown >= PROGRESS_STEP || p === 1) {
          shown = p
          setJob({ id: tr.jobId, name, stage: 'fetching', progress: p, cancelable: true })
        }
      }
    }
    blob = new Blob(chunks, { type })
  } catch (err) {
    if (abort.signal.aborted || tr.phase !== 'fetching') return
    tr.phase = 'failed'
    tr.error = err instanceof LinkApiError ? err.message : 'The download was interrupted. Try the link again.'
    dropJob(tr.jobId)
    return settle(run)
  }
  if (tr.phase !== 'fetching' || run.canceled) return

  tr.phase = 'importing'
  tr.abort = undefined
  jobs.delete(tr.jobId)
  // Decoding can't be canceled; the row drops its cancel button from here on.
  setJob({ id: tr.jobId, name, stage: 'reading', progress: null })
  const file = new File([blob], displayFilename(tr.filename, tr.title), { type: blob.type, lastModified: Date.now() })
  const outcome = await importFileAsJob(file, tr.jobId)

  if (run.canceled) {
    // New project started while this was decoding: don't bring the file back.
    if (outcome.ok && !outcome.existing) store().removeSource(outcome.source.id)
    return
  }
  if (outcome.ok) {
    tr.phase = 'imported'
    tr.source = outcome.source
    tr.existing = outcome.existing
  } else {
    tr.phase = 'failed'
    tr.error = outcome.error.detail ? `${outcome.error.message} ${outcome.error.detail}` : outcome.error.message
  }
  settle(run)
}

// ---------------------------------------------------------------- outcome

const PENDING: TrackPhase[] = ['remote', 'fetching', 'importing']

/** Once nothing is left to wait for, stop the service's leftovers and report. */
function settle(run: Run) {
  if (run.finished) return
  const all = [...run.tracks.values()]
  if (!all.some((t) => t.phase === 'remote') && run.upstreamActive && run.downloadId) {
    // Tracks past the limit, or ones the user canceled, are still queued there.
    run.upstreamActive = false
    void cancelRemote(run.downloadId)
  }
  if (all.some((t) => PENDING.includes(t.phase))) return
  endRun(run)
  for (const t of all) jobs.delete(t.jobId)
  report(run, all)
}

function report(run: Run, all: TrackRun[]) {
  const st = store()
  const imported = all.filter((t) => t.phase === 'imported')
  const failed = all.filter((t) => t.phase === 'failed')
  const attempted = imported.length + failed.length
  if (!attempted) return // everything was canceled by the user

  if (run.kind === 'track' && all.length === 1) {
    const tr = all[0]
    if (tr.phase === 'failed') {
      const hint = hintFor(run.site, tr.error ?? '')
      st.toast(`Couldn’t import “${tr.title}”`, 'error', [tr.error, hint].filter(Boolean).join(' '))
      return
    }
    const source = tr.source!
    st.setActiveSource(source.id)
    if (run.addToTimeline) {
      const clip = st.addClipFromSource(source.id, { start: engine.getTime() })
      const track = clip && useEditor.getState().tracks.find((t) => t.id === clip.trackId)
      if (clip) {
        st.toast(
          tr.existing ? `“${tr.title}” is already in your library · added to ${track?.name ?? 'the timeline'}` : `Imported ${tr.title} · added to ${track?.name ?? 'the timeline'}`,
          'success',
          `Starts at ${formatTime(clip.start)} · ${formatTime(clip.duration)} long`,
        )
        return
      }
    }
    st.toast(tr.existing ? `“${tr.title}” is already in your library` : `Imported ${tr.title}`, tr.existing ? 'info' : 'success')
    return
  }

  if (imported.length) st.setActiveSource(imported[0].source!.id)
  const firstError = failed[0]?.error
  const hint = hintFor(run.site, firstError ?? '')
  const why = firstError ? `${failed.length === 1 ? 'One' : failed.length} couldn’t be imported: ${firstError}${hint ? ` ${hint}` : ''}` : undefined
  if (!imported.length) st.toast(`Couldn’t import “${run.title}”`, 'error', [firstError, hint].filter(Boolean).join(' '))
  else if (!failed.length) st.toast(`Imported ${imported.length} ${imported.length === 1 ? 'track' : 'tracks'} from “${run.title}”`, 'success')
  else st.toast(`Imported ${imported.length} of ${attempted} from “${run.title}”`, 'success', why)
}
