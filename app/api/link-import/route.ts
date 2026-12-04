import { checkLink, MAX_URL_LENGTH, trimDownload, type LinkStatus } from '@/lib/linkImport'
import { clerkEnabled } from '@/lib/auth'
import { errorResponse, guard, isConfigured, signedIn, startDownload, toErrorResponse } from '@/server/saver'

const noStore = { 'Cache-Control': 'no-store' }

/** Cheap check the dialog makes before showing its form. */
export async function GET() {
  const status: LinkStatus = {
    configured: isConfigured(),
    requiresSignIn: clerkEnabled,
    signedIn: await signedIn(),
  }
  return Response.json(status, { headers: noStore })
}

/** Start importing a link. Body: { url }. */
export async function POST(request: Request) {
  const denied = await guard()
  if (denied) return denied

  let url: unknown
  try {
    url = ((await request.json()) as { url?: unknown })?.url
  } catch {
    return errorResponse(400, 'bad_request', 'Send the link as JSON: { "url": "…" }.')
  }
  if (typeof url !== 'string' || !url.trim() || url.length > MAX_URL_LENGTH) {
    return errorResponse(400, 'bad_request', 'Paste a link to import.')
  }
  const check = checkLink(url)
  if (!check.ok) {
    return errorResponse(
      400,
      'unsupported',
      check.reason === 'unsupported'
        ? 'That link isn’t from SoundCloud, YouTube, X or Facebook.'
        : 'That doesn’t look like a link.',
    )
  }

  try {
    const download = trimDownload(await startDownload(check.url, request.signal))
    if (!download) return errorResponse(502, 'upstream', 'The import service sent an answer Tapecut couldn’t read.')
    return Response.json(download, { status: 201, headers: noStore })
  } catch (err) {
    return toErrorResponse(err)
  }
}
