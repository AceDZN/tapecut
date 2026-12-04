import 'server-only'
import { auth } from '@clerk/nextjs/server'
import { clerkEnabled } from '@/lib/auth'
import type { LinkError, LinkErrorCode } from '@/lib/linkImport'

/**
 * Client for the owner's download service (SoundCloud Saver). The API key
 * lives only here, on the server; the browser talks to /api/link-import/*.
 */

const DEFAULT_BASE_URL = 'https://soundcloud-saver.fly.dev'
const START_TIMEOUT_MS = 60_000
const CALL_TIMEOUT_MS = 15_000
const FILE_HEADERS_TIMEOUT_MS = 30_000

function config() {
  const key = process.env.SAVER_API_KEY?.trim() ?? ''
  const base = (process.env.SAVER_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '')
  return { key, base }
}

export const isConfigured = () => config().key !== ''

export class SaverError extends Error {
  constructor(
    readonly status: number,
    readonly code: LinkErrorCode,
    message: string,
  ) {
    super(message)
  }
}

export function errorResponse(status: number, code: LinkErrorCode, error: string): Response {
  const body: LinkError = { error, code }
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function toErrorResponse(err: unknown): Response {
  if (err instanceof SaverError) return errorResponse(err.status, err.code, err.message)
  console.error('link-import: unexpected error', err)
  return errorResponse(502, 'upstream', 'The import service had a problem. Try again in a moment.')
}

/** Whether the current request may use link import. Clerk off (local dev) means open. */
export async function signedIn(): Promise<boolean> {
  if (!clerkEnabled) return true
  try {
    const { userId } = await auth()
    return !!userId
  } catch {
    return false
  }
}

/** Every link-import route starts here: null to proceed, or the response to send. */
export async function guard(): Promise<Response | null> {
  if (!isConfigured()) {
    return errorResponse(503, 'not_configured', 'Link import isn’t set up on this server. Set SAVER_API_KEY and restart it.')
  }
  if (!(await signedIn())) return errorResponse(401, 'sign_in', 'Sign in to import from a link.')
  return null
}

async function readUpstreamError(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown }
    return typeof body.error === 'string' && body.error.trim() ? body.error.trim().slice(0, 500) : null
  } catch {
    return null
  }
}

async function upstreamFailure(res: Response): Promise<SaverError> {
  switch (res.status) {
    case 400:
      return new SaverError(400, 'refused', (await readUpstreamError(res)) ?? 'The import service couldn’t read that link.')
    case 401:
    case 403:
      // The server's key, not the user's fault.
      console.error(`link-import: the download service rejected the API key (${res.status})`)
      return new SaverError(502, 'misconfigured', 'Link import is misconfigured on this server.')
    case 404:
      return new SaverError(404, 'expired', 'That import expired. Try the link again.')
    case 410:
      return new SaverError(410, 'gone', 'That file is no longer available. Try the link again.')
    default:
      console.error(`link-import: the download service answered ${res.status}`)
      return new SaverError(502, 'upstream', 'The import service had a problem. Try again in a moment.')
  }
}

const unreachable = () => new SaverError(504, 'unreachable', 'The import service didn’t respond. Try again in a moment.')

/**
 * Call the service. `timeoutMs` bounds the wait for the response headers only,
 * so a long file body can keep streaming after it.
 */
async function call(
  path: string,
  init: Omit<RequestInit, 'headers' | 'signal'> & {
    timeoutMs: number
    signal?: AbortSignal
    headers?: Record<string, string>
  },
): Promise<Response> {
  const { key, base } = config()
  if (!key) throw new SaverError(503, 'not_configured', 'Link import isn’t set up on this server.')
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), init.timeoutMs)
  const signal = init.signal ? AbortSignal.any([init.signal, timeout.signal]) : timeout.signal
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      ...init,
      signal,
      cache: 'no-store',
      headers: { Accept: 'application/json', ...init.headers, Authorization: `Bearer ${key}` },
    })
  } catch (err) {
    if (init.signal?.aborted) throw err
    throw unreachable()
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) throw await upstreamFailure(res)
  return res
}

async function json(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    throw new SaverError(502, 'upstream', 'The import service sent an answer Tapecut couldn’t read.')
  }
}

export async function startDownload(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await call('/api/v1/downloads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, format: 'mp3' }),
    timeoutMs: START_TIMEOUT_MS,
    signal,
  })
  return json(res)
}

export async function getDownload(id: string, signal?: AbortSignal): Promise<unknown> {
  return json(await call(`/api/v1/downloads/${encodeURIComponent(id)}`, { timeoutMs: CALL_TIMEOUT_MS, signal }))
}

export async function cancelDownload(id: string, signal?: AbortSignal): Promise<unknown> {
  return json(
    await call(`/api/v1/downloads/${encodeURIComponent(id)}`, { method: 'DELETE', timeoutMs: CALL_TIMEOUT_MS, signal }),
  )
}

/** The finished file of one track. The caller streams the body; it is never buffered here. */
export async function fetchFile(trackId: string, signal?: AbortSignal): Promise<Response> {
  return call(`/api/file/${encodeURIComponent(trackId)}`, {
    timeoutMs: FILE_HEADERS_TIMEOUT_MS,
    signal,
    headers: { Accept: 'audio/*' },
  })
}
