import type { Source } from '../types'
import type { DrawWaveformOptions } from './index'

/**
 * Min/max waveform. Three regimes, picked by source frames per device pixel:
 * - >= samplesPerPeak: aggregate precomputed peaks (cheap at any length)
 * - 1 .. samplesPerPeak: min/max straight from the decoded samples
 * - < 1: a line through the individual samples
 * Allocation-free; only touches the visible columns.
 */
export function drawWaveform(ctx: CanvasRenderingContext2D, source: Source, opts: DrawWaveformOptions): void {
  const { x, y, width, height, color } = opts
  if (!(width > 0) || !(height > 0) || !(opts.duration > 0)) return
  const gain = opts.gain ?? 1
  const rate = source.sampleRate
  const totalFrames = source.buffer.length
  const mid = y + height / 2
  const half = height / 2
  const dpr = typeof devicePixelRatio === 'number' ? Math.min(3, Math.max(1, devicePixelRatio)) : 1
  const step = 1 / dpr
  const columns = Math.ceil(width * dpr)
  const frame0 = opts.offset * rate
  const framesPerCol = (opts.duration * rate) / columns
  const spp = source.peaks.samplesPerPeak

  ctx.fillStyle = color
  ctx.strokeStyle = color

  if (framesPerCol < 1) {
    ctx.save()
    drawSampleLine(ctx, source, opts, gain)
    ctx.restore()
    return
  }

  const usePeaks = framesPerCol >= spp
  const peaks = source.peaks.data
  const buckets = peaks.length >> 1
  const chans = source.buffer.numberOfChannels
  const c0 = usePeaks ? null : source.buffer.getChannelData(0)
  const c1 = usePeaks || chans < 2 ? null : source.buffer.getChannelData(1)
  const minH = Math.min(1, height)

  ctx.beginPath()
  for (let col = 0; col < columns; col++) {
    const fa = frame0 + col * framesPerCol
    if (fa >= totalFrames) break
    const fb = Math.min(totalFrames, fa + framesPerCol)
    let min = 0
    let max = 0
    if (usePeaks) {
      const b0 = Math.floor(fa / spp)
      const b1 = Math.min(buckets, Math.max(b0 + 1, Math.ceil(fb / spp)))
      min = Infinity
      max = -Infinity
      for (let b = b0; b < b1; b++) {
        const lo = peaks[b * 2]
        const hi = peaks[b * 2 + 1]
        if (lo < min) min = lo
        if (hi > max) max = hi
      }
      if (min > max) min = max = 0
    } else {
      const i0 = Math.max(0, Math.floor(fa))
      const i1 = Math.min(totalFrames, Math.max(i0 + 1, Math.ceil(fb)))
      min = Infinity
      max = -Infinity
      for (let i = i0; i < i1; i++) {
        const v = c1 ? (c0![i] + c1[i]) * 0.5 : c0![i]
        if (v < min) min = v
        if (v > max) max = v
      }
    }
    let top = mid - max * gain * half
    let bottom = mid - min * gain * half
    if (top < y) top = y
    if (bottom > y + height) bottom = y + height
    let h = bottom - top
    if (h < minH) {
      top = Math.min(Math.max(y, (top + bottom) / 2 - minH / 2), y + height - minH)
      h = minH
    }
    const cx = x + col * step
    const w = Math.min(step, x + width - cx)
    if (w > 0) ctx.rect(cx, top, w, h)
  }
  ctx.fill()
}

function drawSampleLine(
  ctx: CanvasRenderingContext2D,
  source: Source,
  opts: DrawWaveformOptions,
  gain: number,
): void {
  const { x, y, width, height } = opts
  const rate = source.sampleRate
  const total = source.buffer.length
  const c0 = source.buffer.getChannelData(0)
  const c1 = source.buffer.numberOfChannels > 1 ? source.buffer.getChannelData(1) : null
  const pxPerFrame = width / (opts.duration * rate)
  const first = Math.max(0, Math.floor(opts.offset * rate))
  const last = Math.min(total - 1, Math.ceil((opts.offset + opts.duration) * rate))
  const mid = y + height / 2
  const half = height / 2
  const right = x + width
  const yOf = (i: number) => {
    const v = (c1 ? (c0[i] + c1[i]) * 0.5 : c0[i]) * gain
    const py = mid - v * half
    return py < y ? y : py > y + height ? y + height : py
  }
  // Clamp at the edges of the rect rather than drawing outside it.
  const xOf = (i: number) => {
    const px = x + (i - opts.offset * rate) * pxPerFrame
    return px < x ? x : px > right ? right : px
  }
  ctx.lineWidth = 1
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (let i = first; i <= last; i++) {
    const px = xOf(i)
    if (i === first) ctx.moveTo(px, yOf(i))
    else ctx.lineTo(px, yOf(i))
  }
  ctx.stroke()
  // Dots on each sample once they are far enough apart to read individually.
  if (pxPerFrame >= 6) {
    const r = Math.min(2, pxPerFrame / 6)
    ctx.beginPath()
    for (let i = first; i <= last; i++) {
      const px = x + (i - opts.offset * rate) * pxPerFrame
      if (px < x || px > right) continue
      const py = yOf(i)
      ctx.moveTo(px + r, py)
      ctx.arc(px, py, r, 0, Math.PI * 2)
    }
    ctx.fill()
  }
}
