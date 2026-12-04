import { useEffect, useRef, type RefObject } from 'react'
import type { Source, TimeRange } from '../../../types'
import { clamp } from '../../../lib/time'
import { prepareCanvas, useDevicePixelRatio, useElementSize } from '../canvas'
import { paintWaveform, WAVE_COLOR_DIM } from '../wave'
import { clampView, type View } from './view'

interface Props {
  source: Source
  view: View
  setView: (v: View) => void
  selection: TimeRange | null
  cue: number | null
  playheadRef: RefObject<HTMLDivElement | null>
}

/** Whole-file overview with a draggable window showing what the stage displays. */
export function Minimap({ source, view, setView, selection, cue, playheadRef }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const size = useElementSize(wrapRef)
  const dpr = useDevicePixelRatio()
  const total = source.duration
  const drag = useRef<{ pointerId: number; grab: number } | null>(null)
  const viewRef = useRef(view)
  viewRef.current = view

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || size.width < 2 || size.height < 2) return
    const ctx = prepareCanvas(canvas, size.width, size.height)
    if (!ctx) return
    paintWaveform(ctx, source, {
      offset: 0,
      duration: total,
      x: 0,
      y: 3,
      width: size.width,
      height: size.height - 6,
      color: WAVE_COLOR_DIM,
    })
  }, [source, total, size, dpr])

  const timeAt = (clientX: number) => {
    const r = wrapRef.current!.getBoundingClientRect()
    return clamp(((clientX - r.left) / Math.max(1, r.width)) * total, 0, total)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const t = timeAt(e.clientX)
    const v = viewRef.current
    const insideWindow = t >= v.start && t <= v.start + v.dur
    let grab = t - v.start
    if (!insideWindow) {
      // Jump so the clicked point becomes the centre, then keep dragging from there.
      grab = v.dur / 2
      setView(clampView({ start: t - grab, dur: v.dur }, total))
    }
    drag.current = { pointerId: e.pointerId, grab }
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.dataset.dragging = 'true'
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    const v = viewRef.current
    setView(clampView({ start: timeAt(e.clientX) - d.grab, dur: v.dur }, total))
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== e.pointerId) return
    drag.current = null
    delete e.currentTarget.dataset.dragging
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const pct = (t: number) => `${(clamp(t / total, 0, 1) * 100).toFixed(4)}%`
  const whole = view.dur >= total - 1e-6

  return (
    <div
      ref={wrapRef}
      className="sh-minimap"
      data-whole={whole || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="sh-minimap__canvas" />
      {selection && (
        <div
          className="sh-minimap__sel"
          style={{ left: pct(selection.start), width: `max(2px, ${pct(selection.end - selection.start)})` }}
        />
      )}
      {cue != null && <div className="sh-minimap__cue" style={{ left: pct(cue) }} />}
      <div className="sh-minimap__shade" style={{ left: 0, width: pct(view.start) }} />
      <div className="sh-minimap__shade" style={{ left: pct(view.start + view.dur), right: 0 }} />
      <div
        className="sh-minimap__window"
        style={{ left: pct(view.start), width: `max(6px, ${pct(view.dur)})` }}
      />
      <div ref={playheadRef} className="sh-minimap__playhead" hidden />
    </div>
  )
}
