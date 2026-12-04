import { isUuid, trimDownload } from '@/lib/linkImport'
import { cancelDownload, errorResponse, getDownload, guard, toErrorResponse } from '@/server/saver'

type Ctx = { params: Promise<{ id: string }> }

const noStore = { 'Cache-Control': 'no-store' }

async function handle(request: Request, ctx: Ctx, op: typeof getDownload) {
  const denied = await guard()
  if (denied) return denied
  const { id } = await ctx.params
  if (!isUuid(id)) return errorResponse(404, 'expired', 'That import expired. Try the link again.')
  try {
    const download = trimDownload(await op(id, request.signal))
    if (!download) return errorResponse(502, 'upstream', 'The import service sent an answer Tapecut couldn’t read.')
    return Response.json(download, { headers: noStore })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Poll an import. */
export function GET(request: Request, ctx: Ctx) {
  return handle(request, ctx, getDownload)
}

/** Cancel every unfinished track of an import. */
export function DELETE(request: Request, ctx: Ctx) {
  return handle(request, ctx, cancelDownload)
}
