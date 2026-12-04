/**
 * Pure helpers for "Import from link", shared by the route handlers and the
 * browser. Nothing here touches the network, the store or the API key.
 */

export type SiteId = 'soundcloud' | 'youtube' | 'x' | 'facebook'

export interface Site {
  id: SiteId
  name: string
  hosts: readonly string[]
}

/** Exactly the hosts the download service accepts (see its handoff doc). */
export const SITES: readonly Site[] = [
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    hosts: ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com'],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'],
  },
  {
    id: 'x',
    name: 'X',
    hosts: [
      'x.com',
      'www.x.com',
      'mobile.x.com',
      'twitter.com',
      'www.twitter.com',
      'mobile.twitter.com',
    ],
  },
  {
    id: 'facebook',
    name: 'Facebook',
    hosts: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.watch'],
  },
]

export const SITE_NAMES = SITES.map((s) => s.name)

/** A link resolving to a set imports at most this many tracks. */
export const MAX_LINK_TRACKS = 10
export const MAX_URL_LENGTH = 2048

export type LinkCheck =
  | { ok: true; site: Site; url: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'unsupported' }

/**
 * Recognise a pasted link. Accepts a missing scheme ("soundcloud.com/a/b"),
 * any letter case and surrounding whitespace; returns the normalised URL.
 */
export function checkLink(input: string): LinkCheck {
  const text = input.trim()
  if (!text) return { ok: false, reason: 'empty' }
  if (text.length > MAX_URL_LENGTH || /\s/.test(text)) return { ok: false, reason: 'invalid' }

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`

  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, reason: 'invalid' }
  if (!url.hostname.includes('.')) return { ok: false, reason: 'invalid' }
  if (url.username || url.password) return { ok: false, reason: 'invalid' }
  if (url.port && url.port !== '80' && url.port !== '443') return { ok: false, reason: 'unsupported' }

  const host = url.hostname.toLowerCase()
  const site = SITES.find((s) => s.hosts.includes(host))
  if (!site) return { ok: false, reason: 'unsupported' }
  url.protocol = 'https:'
  return { ok: true, site, url: url.toString() }
}

/** The supported link in pasted text, if the text is nothing but that link. */
export function linkFromPastedText(text: string): string | null {
  const t = text.trim()
  if (!t || /\s/.test(t)) return null
  if (!/^https?:\/\//i.test(t) && !/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(t)) return null
  const check = checkLink(t)
  return check.ok ? check.url : null
}

// ------------------------------------------------------------------ files

/**
 * "Forss - Flickermood [293].mp3" -> "Forss - Flickermood.mp3": the bracketed
 * id is the site's own, noise for a person. Same track still yields the same
 * name (and size), so duplicate detection by name + size keeps working.
 */
export function displayFilename(filename: string | null | undefined, fallbackTitle?: string | null): string {
  const raw = (filename ?? '').split(/[\\/]/).pop() ?? ''
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(raw)
  const ext = (extMatch?.[1] ?? 'mp3').toLowerCase()
  let base = extMatch ? raw.slice(0, -extMatch[0].length) : raw
  base = base.replace(/\s*\[[A-Za-z0-9_-]{1,40}\]\s*$/, '')
  base = cleanName(base) || cleanName(fallbackTitle ?? '') || 'Imported audio'
  return `${base}.${ext}`
}

function cleanName(s: string): string {
  let out = s
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
  if (out.length > 120) out = out.slice(0, 120).trim()
  return out
}

// ----------------------------------------------------- API (trimmed) shape

export type DownloadStatus = 'active' | 'done' | 'partial' | 'failed'
export type TrackStatus = 'queued' | 'resolving' | 'downloading' | 'processing' | 'done' | 'error' | 'canceled'

export interface LinkTrack {
  id: string
  title: string
  artist: string | null
  duration: number | null
  status: TrackStatus
  percent: number | null
  error: string | null
  filename: string | null
  filesize: number | null
}

export interface LinkDownload {
  id: string
  status: DownloadStatus
  kind: 'track' | 'playlist'
  title: string
  done: number
  total: number
  /** Tracks beyond MAX_LINK_TRACKS that this app won't import. */
  skipped: number
  tracks: LinkTrack[]
}

export interface LinkStatus {
  configured: boolean
  requiresSignIn: boolean
  signedIn: boolean
}

export type LinkErrorCode =
  | 'not_configured'
  | 'sign_in'
  | 'bad_request'
  | 'unsupported'
  | 'refused'
  | 'misconfigured'
  | 'expired'
  | 'gone'
  | 'unreachable'
  | 'upstream'

export interface LinkError {
  error: string
  code: LinkErrorCode
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s)

export const fileUrl = (trackId: string) => `/api/link-import/file/${encodeURIComponent(trackId)}`

const TRACK_STATUSES: TrackStatus[] = ['queued', 'resolving', 'downloading', 'processing', 'done', 'error', 'canceled']
const DOWNLOAD_STATUSES: DownloadStatus[] = ['active', 'done', 'partial', 'failed']

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * Reduce the service's download object to what the browser needs. Unknown or
 * malformed fields become null; upstream-only fields (file paths, source URLs,
 * artwork, timestamps) are dropped. Returns null when the object is unusable.
 */
export function trimDownload(raw: unknown, limit = MAX_LINK_TRACKS): LinkDownload | null {
  if (!raw || typeof raw !== 'object') return null
  const d = raw as Record<string, unknown>
  if (!isUuid(d.id)) return null
  const rawTracks = Array.isArray(d.tracks) ? d.tracks : []
  const tracks: LinkTrack[] = []
  for (const t of rawTracks.slice(0, limit)) {
    const tr = trimTrack(t)
    if (tr) tracks.push(tr)
  }
  const status = DOWNLOAD_STATUSES.includes(d.status as DownloadStatus) ? (d.status as DownloadStatus) : 'active'
  return {
    id: d.id,
    status,
    kind: d.kind === 'playlist' ? 'playlist' : 'track',
    title: str(d.title) ?? tracks[0]?.title ?? 'Untitled',
    done: num(d.done) ?? 0,
    total: num(d.total) ?? rawTracks.length,
    skipped: Math.max(0, rawTracks.length - limit),
    tracks,
  }
}

function trimTrack(raw: unknown): LinkTrack | null {
  if (!raw || typeof raw !== 'object') return null
  const t = raw as Record<string, unknown>
  if (!isUuid(t.id)) return null
  const percent = num(t.percent)
  return {
    id: t.id,
    title: str(t.title) ?? 'Untitled',
    artist: str(t.artist),
    duration: num(t.duration),
    status: TRACK_STATUSES.includes(t.status as TrackStatus) ? (t.status as TrackStatus) : 'queued',
    percent: percent == null ? null : Math.max(0, Math.min(100, percent)),
    error: str(t.error),
    filename: str(t.filename),
    filesize: num(t.filesize),
  }
}

// ---------------------------------------------------------------- stages

/** Import-job stages a link goes through before the normal file stages. */
export type LinkStage = 'waiting' | 'resolving' | 'downloading' | 'converting' | 'fetching'

/** Map a track's service status to a job stage (null once it has left the service). */
export function stageForTrack(t: Pick<LinkTrack, 'status' | 'percent'>): { stage: LinkStage; progress: number | null } | null {
  const p = t.percent == null ? null : t.percent / 100
  switch (t.status) {
    case 'queued':
      return { stage: 'waiting', progress: null }
    case 'resolving':
      return { stage: 'resolving', progress: null }
    case 'downloading':
      return { stage: 'downloading', progress: p }
    case 'processing':
      return { stage: 'converting', progress: p }
    default:
      return null
  }
}

export type JobStage = LinkStage | 'reading' | 'decoding' | 'analyzing'

const STAGE_LABELS: Record<JobStage, string> = {
  waiting: 'Waiting',
  resolving: 'Reading link',
  downloading: 'Downloading',
  converting: 'Converting',
  fetching: 'Fetching audio',
  reading: 'Reading file',
  decoding: 'Decoding audio',
  analyzing: 'Drawing waveform',
}

/** Label and whole percentage for a stage: "Downloading" + 42, or "Converting…" + null. */
export function stageParts(stage: JobStage, progress: number | null): { text: string; pct: number | null } {
  const base = STAGE_LABELS[stage]
  if (progress == null || !Number.isFinite(progress)) return { text: `${base}…`, pct: null }
  return { text: base, pct: Math.round(Math.max(0, Math.min(1, progress)) * 100) }
}

/** "Downloading 42%", or "Converting…" while the percentage is unknown. */
export function stageLabel(stage: JobStage, progress: number | null): string {
  const { text, pct } = stageParts(stage, progress)
  return pct == null ? text : `${text} ${pct}%`
}

export const isLinkStage = (stage: JobStage): stage is LinkStage =>
  stage === 'waiting' || stage === 'resolving' || stage === 'downloading' || stage === 'converting' || stage === 'fetching'

/** YouTube refuses many cloud servers; its message mentions the bot check. */
export function isBotRefusal(message: string | null | undefined): boolean {
  return !!message && /not a bot|sign in to confirm/i.test(message)
}
export const YOUTUBE_HINT = 'YouTube sometimes refuses the import service. Try again later.'
