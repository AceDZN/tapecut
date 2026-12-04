import { useEditor } from '../../store'
import { engine } from '../../audio'
import { SNAP_PX, laneViewportRect, setDragCursor, setScrollLeft, view } from './view'
import { findSnap, type SnapHit } from './math'

export interface DragPointer {
  clientX: number
  clientY: number
  shiftKey: boolean
  altKey: boolean
  metaKey: boolean
  ctrlKey: boolean
}

export interface DragSpec {
  /** Pixels the pointer must travel before it counts as a drag (0 = immediate). */
  threshold?: number
  /** Cursor forced during the drag. */
  cursor?: string
  /** Scroll the viewport when the pointer nears its edges. */
  autoScroll?: 'x' | 'xy'
  /** Called once when the drag actually starts (threshold crossed). */
  onStart?: (p: DragPointer) => void
  onMove: (p: DragPointer) => void
  /** `dragged` is false for a plain click. */
  onEnd?: (dragged: boolean, p: DragPointer) => void
  /** Escape / pointercancel after the drag started. */
  onCancel?: () => void
}

const snapshot = (e: PointerEvent | DragPointer): DragPointer => ({
  clientX: e.clientX,
  clientY: e.clientY,
  shiftKey: e.shiftKey,
  altKey: e.altKey,
  metaKey: e.metaKey,
  ctrlKey: e.ctrlKey,
})

/**
 * Pointer-drag driver: window listeners from pointerdown, pointer capture
 * only once it's a real drag (so plain clicks keep their target and dblclick
 * still lands on the clip), edge auto-scroll, Escape-cancel.
 */
export function runDrag(down: PointerEvent, captureEl: HTMLElement, spec: DragSpec) {
  const id = down.pointerId
  const x0 = down.clientX
  const y0 = down.clientY
  const threshold = spec.threshold ?? 3
  let dragged = false
  let last = snapshot(down)
  let raf = 0
  let done = false

  const begin = () => {
    dragged = true
    view.gesturing = true
    try {
      captureEl.setPointerCapture(id)
    } catch {
      /* pointer already gone */
    }
    if (spec.cursor) setDragCursor(spec.cursor)
    spec.onStart?.(last)
    if (spec.autoScroll) raf = requestAnimationFrame(scrollTick)
  }

  const scrollTick = () => {
    raf = 0
    if (done) return
    const el = view.scrollEl
    const r = laneViewportRect()
    if (el && r) {
      const vx = edgeVelocity(last.clientX, r.left, r.right)
      const vy = spec.autoScroll === 'xy' ? edgeVelocity(last.clientY, r.top, r.bottom) : 0
      let moved = false
      if (vx) {
        const before = el.scrollLeft
        setScrollLeft(before + vx)
        moved = el.scrollLeft !== before
      }
      if (vy) {
        const before = el.scrollTop
        el.scrollTop = before + vy
        moved = moved || el.scrollTop !== before
      }
      if (moved) spec.onMove(last)
    }
    raf = requestAnimationFrame(scrollTick)
  }

  const cleanup = () => {
    done = true
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    if (raf) cancelAnimationFrame(raf)
    if (captureEl.hasPointerCapture?.(id)) captureEl.releasePointerCapture(id)
    if (dragged) setDragCursor(null)
    view.gesturing = false
    if (view.cancelGesture === cancel) view.cancelGesture = null
  }

  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== id) return
    last = snapshot(e)
    if (!dragged) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < threshold) return
      begin()
    }
    spec.onMove(last)
  }

  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== id) return
    last = snapshot(e)
    cleanup()
    spec.onEnd?.(dragged, last)
  }

  const onCancel = (e: PointerEvent) => {
    if (e.pointerId !== id) return
    cancel()
  }

  const cancel = () => {
    const wasDragged = dragged
    cleanup()
    if (wasDragged) spec.onCancel?.()
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  view.cancelGesture = cancel
  if (threshold === 0) {
    begin()
    spec.onMove(last)
  }
}

const EDGE = 48
const MAX_SPEED = 22

function edgeVelocity(p: number, lo: number, hi: number): number {
  if (p < lo + EDGE) {
    const k = Math.min(1, (lo + EDGE - p) / EDGE)
    return -Math.ceil(k * k * MAX_SPEED)
  }
  if (p > hi - EDGE) {
    const k = Math.min(1, (p - (hi - EDGE)) / EDGE)
    return Math.ceil(k * k * MAX_SPEED)
  }
  return 0
}

/** Undo the history entry pushed at gesture start, without leaving a redo step. */
export function revertGesture() {
  const s = useEditor.getState()
  if (!s.past.length) return
  s.undo()
  useEditor.setState((st) => ({ future: st.future.slice(1) }))
}

// ---------------------------------------------------------------- snapping

/** Edges things snap to: other clips, the playhead, loop bounds and zero. */
export function collectSnapTargets(excludeClipIds: Iterable<string> = []): number[] {
  const s = useEditor.getState()
  const skip = new Set(excludeClipIds)
  const out = [0, engine.getTime()]
  if (s.loop) out.push(s.loop.start, s.loop.end)
  for (const c of Object.values(s.clips)) {
    if (skip.has(c.id)) continue
    out.push(c.start, c.start + c.duration)
  }
  return out
}

export function snapActive(p: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return useEditor.getState().snapEnabled && !(p.metaKey || p.ctrlKey)
}

/** Snap a set of moving edges; threshold is SNAP_PX at the current zoom. */
export function snapEdges(edges: number[], targets: number[]): SnapHit | null {
  return findSnap(edges, targets, SNAP_PX / useEditor.getState().pxPerSec)
}
