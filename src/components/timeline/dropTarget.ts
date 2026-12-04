import type { DragEvent as ReactDragEvent } from 'react'
import { useEditor } from '../../store'
import { MIN_CLIP_DURATION, type TimeRange } from '../../types'
import { clamp } from '../../lib/time'
import {
  CLIP_INSET,
  laneIndexAt,
  laneViewportRect,
  setScrollLeft,
  showGuide,
  timeAtClientX,
  useView,
  view,
} from './view'
import { collectSnapTargets, snapEdges } from './drag'

/** Contract with the shell: see the library/sampler drag source. */
const MIME = 'application/x-tapecut-source'

interface DragPayload {
  sourceId: string
  range: TimeRange | null
}

interface Placement {
  sourceId: string
  range: TimeRange | null
  start: number
  duration: number
  trackIndex: number
  newTrack: boolean
  name: string
}

const hasType = (e: ReactDragEvent) => Array.from(e.dataTransfer.types).includes(MIME)

function currentDrag(): DragPayload | null {
  const d = (window as { __tapecutDrag?: DragPayload | null }).__tapecutDrag
  return d && typeof d.sourceId === 'string' ? d : null
}

function place(clientX: number, clientY: number, bypassSnap: boolean, drag: DragPayload): Placement | null {
  const s = useEditor.getState()
  const src = s.sources[drag.sourceId]
  if (!src) return null
  const r0 = drag.range ? clamp(Math.min(drag.range.start, drag.range.end), 0, src.duration) : 0
  const r1 = drag.range ? clamp(Math.max(drag.range.start, drag.range.end), r0, src.duration) : src.duration
  const duration = Math.max(MIN_CLIP_DURATION, r1 - r0)

  let start = timeAtClientX(clientX)
  let guide: number | null = null
  if (s.snapEnabled && !bypassSnap) {
    const hit = snapEdges([start, start + duration], collectSnapTargets())
    if (hit && start + hit.delta >= 0) {
      start += hit.delta
      guide = hit.at
    }
  }
  showGuide(guide)

  const idx = laneIndexAt(clientY)
  const newTrack = idx >= s.tracks.length
  return {
    sourceId: drag.sourceId,
    range: drag.range,
    start: Math.max(0, start),
    duration,
    trackIndex: newTrack ? s.tracks.length : idx,
    newTrack,
    name: src.name.replace(/\.[^.]+$/, ''),
  }
}

function showGhost(p: Placement | null) {
  const el = view.ghostEl
  if (!el) return
  if (!p) {
    el.style.display = 'none'
    return
  }
  const pps = useEditor.getState().pxPerSec
  const { trackH } = useView.getState()
  el.style.display = 'flex'
  el.style.left = `${p.start * pps}px`
  el.style.top = `${p.trackIndex * trackH + CLIP_INSET}px`
  el.style.width = `${Math.max(2, p.duration * pps)}px`
  el.style.height = `${trackH - CLIP_INSET * 2}px`
  el.dataset.newTrack = p.newTrack ? 'true' : 'false'
  const color = p.newTrack ? 'var(--accent)' : (useEditor.getState().tracks[p.trackIndex]?.color ?? 'var(--accent)')
  el.style.setProperty('--c', color)
  const label = p.newTrack ? `${p.name}  ·  new track` : p.name
  if (el.textContent !== label) el.textContent = label
}

let hideTimer = 0

function clearGhost() {
  window.clearTimeout(hideTimer)
  showGhost(null)
  showGuide(null)
}

function edgeScroll(clientX: number) {
  const r = laneViewportRect()
  const el = view.scrollEl
  if (!r || !el) return
  if (clientX < r.left + 40) setScrollLeft(el.scrollLeft - 16)
  else if (clientX > r.right - 40) setScrollLeft(el.scrollLeft + 16)
}

export function onLanesDragOver(e: ReactDragEvent<HTMLDivElement>) {
  // OS file drags (and anything else) bubble to the shell's global drop handler.
  if (!hasType(e)) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  window.clearTimeout(hideTimer)
  const drag = currentDrag()
  showGhost(drag ? place(e.clientX, e.clientY, e.metaKey || e.ctrlKey, drag) : null)
  edgeScroll(e.clientX)
}

export function onLanesDragLeave(e: ReactDragEvent<HTMLDivElement>) {
  if (!hasType(e)) return
  // dragleave fires when crossing children; only hide if no dragover follows.
  window.clearTimeout(hideTimer)
  hideTimer = window.setTimeout(clearGhost, 80)
}

export function onLanesDrop(e: ReactDragEvent<HTMLDivElement>) {
  if (!hasType(e)) return
  e.preventDefault()
  clearGhost()
  let drag: DragPayload | null = null
  try {
    const parsed = JSON.parse(e.dataTransfer.getData(MIME)) as DragPayload
    if (parsed && typeof parsed.sourceId === 'string') drag = parsed
  } catch {
    drag = currentDrag()
  }
  if (!drag) return
  const p = place(e.clientX, e.clientY, e.metaKey || e.ctrlKey, drag)
  showGuide(null)
  if (!p) return

  const s = useEditor.getState()
  if (p.newTrack) {
    const track = s.addTrack()
    useEditor.getState().addClipFromSource(p.sourceId, { trackId: track.id, start: p.start, range: p.range })
    // addTrack + addClip each recorded history; fold them into one undo step.
    useEditor.setState((st) => ({ past: st.past.slice(0, -1) }))
  } else {
    s.addClipFromSource(p.sourceId, { trackId: s.tracks[p.trackIndex].id, start: p.start, range: p.range })
  }
}
