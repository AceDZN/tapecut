import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { GripVertical } from 'lucide-react'
import type { Source, TimeRange } from '../../../types'
import { clamp, formatTime } from '../../../lib/time'
import { prepareCanvas, useDevicePixelRatio, useElementSize } from '../canvas'
import { beginSourceDrag, endSourceDrag } from '../dnd'
import { paintWaveform, WAVE_ACCENT } from '../wave'
import { clampView, readoutPrecision, sameView, stepPrecision, tickStep, zoomAround, type View } from './view'

export const RULER_H = 30
const DRAG_THRESHOLD = 3
const EDGE_ZONE = 36
const MIN_SELECTION = 0.005

interface Props {
  source: Source
  view: View
  setView: (v: View) => void
  selection: TimeRange | null
  setSelection: (r: TimeRange | null) => void
  cue: number | null
  setCue: (t: number | null) => void
  /** True while a pointer gesture on the stage is changing the selection. */
  draggingRef: RefObject<boolean>
  playheadRef: RefObject<HTMLDivElement | null>
  clipLabel: string
}

type Mode = 'pending' | 'pending-body' | 'create' | 'move'
interface DragState {
  mode: Mode
  pointerId: number
  downX: number
  lastX: number
  /** create: fixed edge. */
  anchor: number
  /** move: grab point relative to selection start, and length. */
  grab: number
  len: number
}

export function WaveStage({
  source,
  view,
  setView,
  selection,
  setSelection,
  cue,
  setCue,
  draggingRef,
  playheadRef,
  clipLabel,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hoverRef = useRef<HTMLDivElement>(null)
  const hoverLabelRef = useRef<HTMLSpanElement>(null)
  const size = useElementSize(wrapRef)
  const dpr = useDevicePixelRatio()
  const total = source.duration

  // Latest values for imperative handlers (pointer/wheel/rAF) without re-binding.
  const viewRef = useRef(view)
  const selRef = useRef(selection)
  useLayoutEffect(() => {
    viewRef.current = view
    selRef.current = selection
  })

  const dragRef = useRef<DragState | null>(null)
  const panRaf = useRef(0)

  // ------------------------------------------------------------------ draw
  useEffect(() => {
    const canvas = canvasRef.current
    const { width, height } = size
    if (!canvas || width < 2 || height < RULER_H + 8) return
    const ctx = prepareCanvas(canvas, width, height)
    if (!ctx) return

    const pxPerSec = width / view.dur
    const xOf = (t: number) => (t - view.start) * pxPerSec
    const waveTop = RULER_H + 6
    const waveH = height - waveTop - (height > 190 ? 54 : 6)

    // ruler + grid
    const step = tickStep(pxPerSec)
    const minor = step / 5
    const precision = stepPrecision(step)
    ctx.font = '500 14px "JetBrains Mono Variable", ui-monospace, monospace'
    ctx.textBaseline = 'middle'
    const first = Math.floor(view.start / minor) * minor
    for (let i = 0; ; i++) {
      const t = first + i * minor
      if (t > view.start + view.dur) break
      if (t < 0) continue
      const x = Math.round(xOf(t)) + 0.5
      const isMajor = Math.abs(t / step - Math.round(t / step)) < 1e-6
      if (isMajor) {
        ctx.fillStyle = 'rgba(255,255,255,0.035)'
        ctx.fillRect(x - 0.5, RULER_H, 1, height - RULER_H)
        ctx.fillStyle = 'rgba(255,255,255,0.22)'
        ctx.fillRect(x - 0.5, RULER_H - 8, 1, 8)
        ctx.fillStyle = 'rgba(241,228,240,0.9)'
        ctx.fillText(formatTime(t, { precision }), x + 4, RULER_H / 2 - 1)
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.12)'
        ctx.fillRect(x - 0.5, RULER_H - 4, 1, 4)
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.07)'
    ctx.fillRect(0, RULER_H - 0.5, width, 1)

    // centre line
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.fillRect(0, Math.round(waveTop + waveH / 2), width, 1)

    const waveOpts = { offset: view.start, duration: view.dur, x: 0, y: waveTop, width, height: waveH }
    paintWaveform(ctx, source, { ...waveOpts, color: '#f2e5cf' })

    if (selection) {
      const x0 = clamp(xOf(selection.start), 0, width)
      const x1 = clamp(xOf(selection.end), 0, width)
      // Dim the outside, then repaint the inside in the accent colour.
      ctx.fillStyle = 'rgba(16,14,18,0.18)'
      if (x0 > 0) ctx.fillRect(0, RULER_H, x0, height - RULER_H)
      if (x1 < width) ctx.fillRect(x1, RULER_H, width - x1, height - RULER_H)
      if (x1 - x0 > 0.5) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(x0, RULER_H, x1 - x0, height - RULER_H)
        ctx.clip()
        ctx.clearRect(x0, waveTop, x1 - x0, waveH)
        ctx.fillStyle = 'rgba(255,255,255,0.06)'
        ctx.fillRect(x0, Math.round(waveTop + waveH / 2), x1 - x0, 1)
        paintWaveform(ctx, source, { ...waveOpts, color: WAVE_ACCENT })
        ctx.restore()
      }
    }
  }, [source, view, selection, size, dpr])

  // ------------------------------------------------------------ coordinates
  const timeAt = (clientX: number) => {
    const el = wrapRef.current
    if (!el) return 0
    const r = el.getBoundingClientRect()
    const v = viewRef.current
    return clamp(v.start + ((clientX - r.left) / Math.max(1, r.width)) * v.dur, 0, total)
  }

  const applyDrag = (clientX: number) => {
    const d = dragRef.current
    if (!d) return
    if (d.mode === 'pending' || d.mode === 'pending-body') {
      if (Math.abs(clientX - d.downX) < DRAG_THRESHOLD) return
      d.mode = d.mode === 'pending' ? 'create' : 'move'
    }
    const t = timeAt(clientX)
    if (d.mode === 'create') {
      setSelection({ start: Math.min(d.anchor, t), end: Math.max(d.anchor, t) })
    } else if (d.mode === 'move') {
      const start = clamp(t - d.grab, 0, Math.max(0, total - d.len))
      setSelection({ start, end: start + d.len })
    }
  }

  /** -1..1 (beyond at the very edge) when the pointer is near the stage edges, else 0. */
  const edgeSpeed = (clientX: number) => {
    const el = wrapRef.current
    if (!el) return 0
    const r = el.getBoundingClientRect()
    const rel = clientX - r.left
    if (rel < EDGE_ZONE) return -Math.min(1.6, (EDGE_ZONE - rel) / EDGE_ZONE)
    if (rel > r.width - EDGE_ZONE) return Math.min(1.6, (rel - (r.width - EDGE_ZONE)) / EDGE_ZONE)
    return 0
  }

  const runAutoPan = () => {
    if (panRaf.current) return
    const tick = () => {
      const d = dragRef.current
      const speed = d && (d.mode === 'create' || d.mode === 'move') ? edgeSpeed(d.lastX) : 0
      if (!d || speed === 0) {
        panRaf.current = 0
        return
      }
      const v = viewRef.current
      const next = clampView({ start: v.start + speed * v.dur * 0.02, dur: v.dur }, total)
      if (!sameView(next, v)) {
        viewRef.current = next
        setView(next)
        applyDrag(d.lastX)
      }
      panRaf.current = requestAnimationFrame(tick)
    }
    panRaf.current = requestAnimationFrame(tick)
  }

  useEffect(() => () => cancelAnimationFrame(panRaf.current), [])

  // ---------------------------------------------------------------- pointer
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-hit]')?.dataset.hit
    if (hit === 'grip') return // native HTML5 drag to the timeline
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const t = timeAt(e.clientX)
    const sel = selRef.current
    const base = { pointerId: e.pointerId, downX: e.clientX, lastX: e.clientX, anchor: t, grab: 0, len: 0 }
    if (hit === 'start' && sel) dragRef.current = { ...base, mode: 'create', anchor: sel.end }
    else if (hit === 'end' && sel) dragRef.current = { ...base, mode: 'create', anchor: sel.start }
    else if (hit === 'body' && sel) {
      dragRef.current = { ...base, mode: 'pending-body', grab: t - sel.start, len: sel.end - sel.start }
    } else dragRef.current = { ...base, mode: 'pending' }
    draggingRef.current = true
    wrapRef.current?.setAttribute('data-gesture', dragRef.current.mode)
  }

  const updateHover = (clientX: number) => {
    const el = wrapRef.current
    const hover = hoverRef.current
    const label = hoverLabelRef.current
    if (!el || !hover || !label) return
    const r = el.getBoundingClientRect()
    const x = clamp(clientX - r.left, 0, r.width)
    hover.style.transform = `translateX(${x}px)`
    hover.dataset.flip = x > r.width - 90 ? 'true' : 'false'
    label.textContent = formatTime(timeAt(clientX), { precision: readoutPrecision(viewRef.current.dur) })
    hover.hidden = false
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    updateHover(e.clientX)
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    d.lastX = e.clientX
    applyDrag(e.clientX)
    wrapRef.current?.setAttribute('data-gesture', d.mode)
    if (edgeSpeed(e.clientX) !== 0) runAutoPan()
  }

  const finish = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    dragRef.current = null
    cancelAnimationFrame(panRaf.current)
    panRaf.current = 0
    wrapRef.current?.removeAttribute('data-gesture')
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const r = e.currentTarget.getBoundingClientRect()
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
    if (!inside && hoverRef.current) hoverRef.current.hidden = true
    if (!cancelled) {
      const sel = selRef.current
      const isClick = d.mode === 'pending' || d.mode === 'pending-body'
      const tooShort = d.mode === 'create' && (!sel || sel.end - sel.start < MIN_SELECTION)
      if (isClick || tooShort) {
        setSelection(null)
        setCue(isClick ? timeAt(e.clientX) : d.anchor)
      } else {
        setCue(null)
      }
    }
    // Let the selection-changed effect see this gesture as ours before clearing.
    requestAnimationFrame(() => {
      draggingRef.current = false
    })
  }

  // ------------------------------------------------------------------ wheel
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.width : 1
      const dx = e.deltaX * unit
      const dy = e.deltaY * unit
      const v = viewRef.current
      let next: View
      if (e.ctrlKey || e.metaKey) {
        // Trackpad pinch arrives as ctrl+wheel with small deltas; mouse wheels send ~100 per notch.
        const factor = Math.exp(clamp(dy, -40, 40) * 0.01)
        const frac = clamp((e.clientX - r.left) / r.width, 0, 1)
        next = zoomAround(v, factor, v.start + frac * v.dur, frac, total)
      } else {
        const delta = e.shiftKey ? dy || dx : Math.abs(dx) > Math.abs(dy) ? dx : dy
        next = clampView({ start: v.start + (delta / r.width) * v.dur, dur: v.dur }, total)
      }
      if (!sameView(next, v)) {
        viewRef.current = next
        setView(next)
        const d = dragRef.current
        if (d) applyDrag(d.lastX)
      }
      updateHover(e.clientX)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // Handlers read live values through refs; rebinding only matters when the source changes.
  }, [total])

  // -------------------------------------------------------------- overlays
  const width = size.width
  const pxPerSec = width > 0 ? width / view.dur : 0
  const xOf = (t: number) => (t - view.start) * pxPerSec
  const selVisible = !!selection && width > 0 && xOf(selection.end) >= -1 && xOf(selection.start) <= width + 1
  const sx0 = selection ? xOf(selection.start) : 0
  const sx1 = selection ? xOf(selection.end) : 0
  const bodyLeft = clamp(sx0, -2, width + 2)
  const bodyRight = clamp(sx1, -2, width + 2)
  const bodyW = Math.max(1, bodyRight - bodyLeft)
  const cueX = cue != null ? xOf(cue) : -1
  const cueVisible = cue != null && cueX >= 0 && cueX <= width

  return (
    <div
      ref={wrapRef}
      className="sh-stage"
      data-roomy={size.height > 190 || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, true)}
      onPointerLeave={() => {
        if (!dragRef.current && hoverRef.current) hoverRef.current.hidden = true
      }}
      role="application"
      aria-label="Source waveform. Drag to select a range; click to set a cue point."
    >
      <canvas ref={canvasRef} className="sh-stage__canvas" aria-hidden="true" />

      {selVisible && selection && (
        <>
          <div className="sh-sel" data-hit="body" style={{ transform: `translateX(${bodyLeft}px)`, width: bodyW }}>
            {bodyW > 30 && (
              <div
                className="sh-sel__grip"
                data-hit="grip"
                data-compact={bodyW < 132 || undefined}
                draggable
                onDragStart={(e) => beginSourceDrag(e, source.id, selection, clipLabel, formatTime(selection.end - selection.start))}
                onDragEnd={endSourceDrag}
                title="Drag onto the timeline"
              >
                <GripVertical aria-hidden="true" />
                <span>Drag to timeline</span>
              </div>
            )}
          </div>
          {sx0 >= -1 && sx0 <= width + 1 && (
            <div className="sh-sel__handle" data-hit="start" style={{ transform: `translateX(${sx0}px)` }} aria-hidden="true">
              <span className="sh-sel__knob" />
            </div>
          )}
          {sx1 >= -1 && sx1 <= width + 1 && (
            <div className="sh-sel__handle" data-hit="end" style={{ transform: `translateX(${sx1}px)` }} aria-hidden="true">
              <span className="sh-sel__knob" />
            </div>
          )}
        </>
      )}

      {cueVisible && <div className="sh-cue" style={{ transform: `translateX(${cueX}px)` }} aria-hidden="true" />}

      <div ref={playheadRef} className="sh-stage__playhead" hidden aria-hidden="true" />

      <div ref={hoverRef} className="sh-stage__hover" hidden aria-hidden="true">
        <span ref={hoverLabelRef} className="sh-stage__hover-label mono" />
      </div>
    </div>
  )
}
