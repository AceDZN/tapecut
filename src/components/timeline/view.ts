import { create } from 'zustand'
import { getProjectDuration, useEditor } from '../../store'
import { MAX_PX_PER_SEC, MIN_PX_PER_SEC } from '../../types'
import { engine } from '../../audio'
import { clamp } from '../../lib/time'
import { tickSteps } from './math'

/**
 * View state for the timeline that is NOT part of the document: scroll
 * geometry, which slice of content has canvases mounted, and the imperative
 * handles (scroll container, overlays) that per-frame code writes to.
 */

/** Width of one waveform / ruler canvas tile, CSS px. */
export const TILE_W = 1024
/** Vertical inset of a clip inside its lane, and its name strip. */
export const CLIP_INSET = 3
export const CLIP_HEAD_H = 17
/** Pointer distance (px) within which edges snap. */
export const SNAP_PX = 8

interface ViewState {
  trackH: number
  headerW: number
  rulerH: number
  dpr: number
  /** Bumped when web fonts finish loading so canvas text redraws. */
  fontRev: number
  /** Width of the visible lane area (scroll viewport minus header column). */
  viewportW: number
  /** Content-px slice that has canvas tiles mounted (viewport plus margin). */
  winStart: number
  winEnd: number
}

export const useView = create<ViewState>(() => ({
  trackH: 96,
  headerW: 208,
  rulerH: 30,
  dpr: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
  fontRev: 0,
  viewportW: 800,
  winStart: 0,
  winEnd: 2400,
}))

export const view = {
  scrollEl: null as HTMLDivElement | null,
  contentEl: null as HTMLDivElement | null,
  lanesEl: null as HTMLDivElement | null,
  playheadEl: null as HTMLDivElement | null,
  playheadHeadEl: null as HTMLDivElement | null,
  guideEl: null as HTMLDivElement | null,
  tipEl: null as HTMLDivElement | null,
  marqueeEl: null as HTMLDivElement | null,
  ghostEl: null as HTMLDivElement | null,
  /** Time the content must reach to the right; set by zoom so the anchored scroll position exists. */
  extent: 0,
  /** Last scrollLeft we set (or observed); a scroll event that disagrees came from the user. */
  expectedScrollLeft: 0,
  /** Playhead following is paused because the user scrolled away during playback. */
  followSuspended: false,
  /** A pointer gesture (clip drag, marquee, scrub...) is in progress. */
  gesturing: false,
  /** Cancels the in-flight gesture (Escape). Null when idle. */
  cancelGesture: null as null | (() => void),
}

// ---------------------------------------------------------------- coordinates

/** Content x (px from time 0) under a client x. */
export function laneX(clientX: number): number {
  const el = view.lanesEl
  if (!el) return 0
  return clientX - el.getBoundingClientRect().left
}

export function laneY(clientY: number): number {
  const el = view.lanesEl
  if (!el) return 0
  return clientY - el.getBoundingClientRect().top
}

export function timeAtClientX(clientX: number): number {
  return Math.max(0, laneX(clientX) / useEditor.getState().pxPerSec)
}

/** Raw lane index under a client y (may be >= tracks.length, never < 0). */
export function laneIndexAt(clientY: number): number {
  return Math.max(0, Math.floor(laneY(clientY) / useView.getState().trackH))
}

/** Bounds of the visible lane area in client coordinates. */
export function laneViewportRect() {
  const el = view.scrollEl
  if (!el) return null
  const r = el.getBoundingClientRect()
  const { headerW, rulerH } = useView.getState()
  return {
    left: r.left + headerW,
    right: r.left + el.clientWidth,
    top: r.top + rulerH,
    bottom: r.top + el.clientHeight,
  }
}

// ---------------------------------------------------------------- scrolling

export function setScrollLeft(px: number) {
  const el = view.scrollEl
  if (!el) return
  el.scrollLeft = Math.max(0, px)
  view.expectedScrollLeft = el.scrollLeft
  updateWindow()
}

/** Re-center the mounted canvas window when the viewport nears its edges. */
export function updateWindow(force = false) {
  const el = view.scrollEl
  if (!el) return
  const { viewportW: vw, winStart, winEnd } = useView.getState()
  const sl = el.scrollLeft
  const margin = vw * 0.5
  const nearLeft = winStart > 0 && sl - winStart < margin
  const nearRight = winEnd - (sl + vw) < margin
  if (!force && !nearLeft && !nearRight) return
  useView.setState({ winStart: Math.max(0, sl - vw), winEnd: sl + vw * 2 })
}

/**
 * Size the scrollable content: past the project end by some slack, never
 * narrower than what's currently on screen (so edits never yank the view).
 * Written as CSS variables so React doesn't re-render on every drag frame.
 */
export function applyContentWidth() {
  const content = view.contentEl
  if (!content) return
  const s = useEditor.getState()
  const { viewportW: vw } = useView.getState()
  const pps = s.pxPerSec
  const endTime = Math.max(getProjectDuration(s), s.loop?.end ?? 0, view.extent)
  const slack = Math.max(vw * 0.5, 240)
  const scrolled = view.scrollEl ? view.scrollEl.scrollLeft + vw : 0
  const w = Math.ceil(Math.max(endTime * pps + slack, vw + 240, scrolled))
  content.style.setProperty('--tl-content-w', `${w}px`)

  const steps = tickSteps(pps)
  const majorPx = steps.major * pps
  const minorPx = steps.minor * pps
  content.style.setProperty('--tl-major-px', `${majorPx}px`)
  content.style.setProperty('--tl-minor-px', `${minorPx >= 12 ? minorPx : majorPx}px`)
}

// ---------------------------------------------------------------- zoom

/** Zoom so `anchorTime` stays at `anchorViewX` px from the lane viewport's left edge. */
export function zoomAt(nextPps: number, anchorTime: number, anchorViewX: number) {
  const pps = clamp(nextPps, MIN_PX_PER_SEC, MAX_PX_PER_SEC)
  const vw = useView.getState().viewportW
  view.extent = anchorTime + (vw - anchorViewX) / pps
  useEditor.getState().setPxPerSec(pps)
  applyContentWidth()
  setScrollLeft(anchorTime * pps - anchorViewX)
  // Again now that scrollLeft is in the new scale (the first pass kept the old view's width).
  applyContentWidth()
  updateWindow(true)
}

/** Zoom by a factor anchored at the playhead if visible, else the viewport centre. */
export function zoomBy(factor: number) {
  zoomToPps(useEditor.getState().pxPerSec * factor)
}

export function zoomToPps(nextPps: number) {
  const el = view.scrollEl
  const pps = useEditor.getState().pxPerSec
  const vw = useView.getState().viewportW
  const sl = el?.scrollLeft ?? 0
  const t = engine.getTime()
  const px = t * pps - sl
  if (px >= 0 && px <= vw) zoomAt(nextPps, t, px)
  else zoomAt(nextPps, (sl + vw / 2) / pps, vw / 2)
}

export function zoomToFit() {
  const s = useEditor.getState()
  const dur = Math.max(getProjectDuration(s), s.loop?.end ?? 0)
  const vw = useView.getState().viewportW
  view.extent = 0
  if (dur <= 0) {
    useEditor.getState().setPxPerSec(80)
  } else {
    useEditor.getState().setPxPerSec((vw - 24) / (dur * 1.02))
  }
  setScrollLeft(0)
  applyContentWidth()
  updateWindow(true)
}

/** Slider position 0..1 <-> px/sec on a log scale. */
export const ppsToZoomPos = (pps: number) =>
  Math.log(pps / MIN_PX_PER_SEC) / Math.log(MAX_PX_PER_SEC / MIN_PX_PER_SEC)
export const zoomPosToPps = (pos: number) =>
  MIN_PX_PER_SEC * Math.pow(MAX_PX_PER_SEC / MIN_PX_PER_SEC, clamp(pos, 0, 1))

// ---------------------------------------------------------------- overlays

export function showGuide(time: number | null) {
  const el = view.guideEl
  if (!el) return
  if (time == null) {
    el.style.display = 'none'
    return
  }
  const x = time * useEditor.getState().pxPerSec
  el.style.display = 'block'
  el.style.transform = `translateX(${Math.round(x)}px)`
}

export function showTip(clientX: number, clientY: number, text: string | null) {
  const el = view.tipEl
  if (!el) return
  if (text == null) {
    el.style.display = 'none'
    return
  }
  el.textContent = text
  el.style.display = 'block'
  el.style.transform = `translate(${Math.round(laneX(clientX) + 14)}px, ${Math.round(laneY(clientY) + 18)}px)`
}

/** Force a cursor everywhere during a drag so it doesn't flicker over other elements. */
export function setDragCursor(cursor: string | null) {
  const root = document.documentElement
  if (cursor) {
    root.style.setProperty('--tl-drag-cursor', cursor)
    root.setAttribute('data-tl-dragging', '')
  } else {
    root.style.removeProperty('--tl-drag-cursor')
    root.removeAttribute('data-tl-dragging')
  }
}
