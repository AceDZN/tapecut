import { isUuid } from '@/lib/linkImport'
import { errorResponse, fetchFile, guard, toErrorResponse } from '@/server/saver'

/** Stream one finished track's file through, without buffering it. */
export async function GET(request: Request, { params }: { params: Promise<{ trackId: string }> }) {
  const denied = await guard()
  if (denied) return denied
  const { trackId } = await params
  if (!isUuid(trackId)) return errorResponse(404, 'gone', 'That file is no longer available. Try the link again.')
  try {
    const upstream = await fetchFile(trackId, request.signal)
    const headers = new Headers({
      'Content-Type': upstream.headers.get('Content-Type') || 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    const length = upstream.headers.get('Content-Length')
    if (length && /^\d+$/.test(length)) {
      headers.set('Content-Length', length)
      // Next.js drops Content-Length from route handler responses; this one survives for progress.
      headers.set('X-File-Size', length)
    }
    return new Response(upstream.body, { status: 200, headers })
  } catch (err) {
    return toErrorResponse(err)
  }
}
