import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { uid, useEditor } from '../../store'
import { MIN_CLIP_DURATION, type Clip } from '../../types'
import { clamp, formatTime } from '../../lib/time'
import {
  CLIP_INSET,
  laneIndexAt,
  laneX,
  laneY,
  showGuide,
  showTip,
  timeAtClientX,
  useView,
  view,
} from './view'
import { collectSnapTargets, revertGesture, runDrag, snapActive, snapEdges } from './drag'
import { revealInSampler, seekTo } from './actions'

type Zone = 'trim-start' | 'trim-end' | 'fade-in' | 'fade-out'

/** Delegated pointerdown for the whole lane area: clips, their handles, and empty space. */
export function onLanesPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
  if (e.button !== 0) return
  const lanes = e.currentTarget
  const target = e.target as HTMLElement
  // We preventDefault (no text selection / native image drag), so blur fields manually.
  const active = document.activeElement as HTMLElement | null
  if (active && active !== document.body && active.blur) active.blur()
  e.preventDefault()

  const clipEl = target.closest<HTMLElement>('[data-clip-id]')
  if (!clipEl) return emptyGesture(e.nativeEvent, lanes)
  const id = clipEl.dataset.clipId!
  const zone = target.closest<HTMLElement>('[data-zone]')?.dataset.zone as Zone | undefined
  clipGesture(e.nativeEvent, lanes, id, zone)
}

export function onLanesDoubleClick(e: ReactMouseEvent<HTMLDivElement>) {
  const target = e.target as HTMLElement
  const clipEl = target.closest<HTMLElement>('[data-clip-id]')
  if (!clipEl) return
  const id = clipEl.dataset.clipId!
  const zone = target.closest<HTMLElement>('[data-zone]')?.dataset.zone
  if (zone === 'fade-in' || zone === 'fade-out') {
    const s = useEditor.getState()
    s.pushHistory()
    s.updateClip(id, zone === 'fade-in' ? { fadeIn: 0 } : { fadeOut: 0 })
    return
  }
  revealInSampler(id)
}

// ---------------------------------------------------------------- clips

function clipGesture(e: PointerEvent, lanes: HTMLElement, id: string, zone: Zone | undefined) {
  const s = useEditor.getState()
  const clip = s.clips[id]
  if (!clip) return
  const wasSelected = s.selectedClipIds.includes(id)
  const additive = e.shiftKey || e.metaKey || e.ctrlKey
  let collapseOnClick = false

  if (zone) {
    if (!wasSelected) s.selectClips([id], additive)
  } else if (additive) {
    s.selectClips([id], true)
    if (wasSelected) {
      s.selectTrack(clip.trackId)
      return // toggled off: nothing to drag
    }
  } else if (!wasSelected) {
    s.selectClips([id])
  } else {
    collapseOnClick = s.selectedClipIds.length > 1
  }
  s.selectTrack(clip.trackId)

  if (zone === 'trim-start' || zone === 'trim-end') trimGesture(e, lanes, clip, zone)
  else if (zone === 'fade-in' || zone === 'fade-out') fadeGesture(e, lanes, clip, zone)
  else moveGesture(e, lanes, id, collapseOnClick)
}

interface Moving {
  id: string
  start: number
  dur: number
  idx: number
}

function moveGesture(e: PointerEvent, lanes: HTMLElement, grabbedId: string, collapseOnClick: boolean) {
  const tDown = timeAtClientX(e.clientX)
  const laneDown = laneIndexAt(e.clientY)
  let moving: Moving[] = []
  let primary: Moving | undefined
  let targets: number[] = []
  let trackIds: string[] = []
  let minStart = 0
  let minIdx = 0
  let maxIdx = 0

  const finish = () => {
    delete lanes.dataset.gesture
    showGuide(null)
    showTip(0, 0, null)
  }

  runDrag(e, lanes, {
    cursor: 'grabbing',
    autoScroll: 'xy',
    onStart: (p) => {
      const s = useEditor.getState()
      s.pushHistory()
      trackIds = s.tracks.map((t) => t.id)
      const ids = s.selectedClipIds.filter((cid) => s.clips[cid])
      if (!ids.includes(grabbedId)) ids.push(grabbedId)
      targets = collectSnapTargets(ids)
      moving = ids
        .map((cid) => {
          const c = s.clips[cid]
          return { id: cid, start: c.start, dur: c.duration, idx: trackIds.indexOf(c.trackId) }
        })
        .filter((m) => m.idx >= 0)
      primary = moving.find((m) => m.id === grabbedId)
      minStart = Math.min(...moving.map((m) => m.start))
      minIdx = Math.min(...moving.map((m) => m.idx))
      maxIdx = Math.max(...moving.map((m) => m.idx))

      // Alt-drag: leave copies behind at the original spots, keep dragging the originals.
      if (p.altKey) {
        useEditor.setState((st) => {
          const clips = { ...st.clips }
          for (const m of moving) {
            const copy: Clip = { ...st.clips[m.id], id: uid() }
            clips[copy.id] = copy
          }
          return { clips }
        })
      }
      lanes.dataset.gesture = p.altKey ? 'copy' : 'move'
    },
    onMove: (p) => {
      if (!moving.length) return
      let dt = Math.max(timeAtClientX(p.clientX) - tDown, -minStart)
      let guide: number | null = null
      if (snapActive(p)) {
        const edges: number[] = []
        for (const m of moving) edges.push(m.start + dt, m.start + m.dur + dt)
        const hit = snapEdges(edges, targets)
        if (hit && dt + hit.delta >= -minStart - 1e-9) {
          dt = Math.max(dt + hit.delta, -minStart)
          guide = hit.at
        }
      }
      const dIdx = clamp(laneIndexAt(p.clientY) - laneDown, -minIdx, trackIds.length - 1 - maxIdx)
      useEditor.setState((st) => {
        const clips = { ...st.clips }
        for (const m of moving) {
          const c = clips[m.id]
          if (!c) continue
          clips[m.id] = { ...c, start: Math.max(0, m.start + dt), trackId: trackIds[m.idx + dIdx] }
        }
        return { clips }
      })
      showGuide(guide)
      if (primary) showTip(p.clientX, p.clientY, formatTime(primary.start + dt))
    },
    onEnd: (dragged) => {
      finish()
      if (!dragged && collapseOnClick) useEditor.getState().selectClips([grabbedId])
    },
    onCancel: () => {
      finish()
      revertGesture()
    },
  })
}

function trimGesture(e: PointerEvent, lanes: HTMLElement, c0: Clip, side: 'trim-start' | 'trim-end') {
  const tDown = timeAtClientX(e.clientX)
  const srcDur = useEditor.getState().sources[c0.sourceId]?.duration ?? Infinity
  let targets: number[] = []

  const finish = () => {
    delete lanes.dataset.gesture
    showGuide(null)
    showTip(0, 0, null)
  }

  runDrag(e, lanes, {
    threshold: 2,
    cursor: 'ew-resize',
    autoScroll: 'x',
    onStart: () => {
      useEditor.getState().pushHistory()
      targets = collectSnapTargets([c0.id])
      lanes.dataset.gesture = 'trim'
    },
    onMove: (p) => {
      const dt = timeAtClientX(p.clientX) - tDown
      const snap = snapActive(p)
      let guide: number | null = null
      const fades = { fadeIn: c0.fadeIn, fadeOut: c0.fadeOut }
      if (side === 'trim-start') {
        // Can't reveal audio before the source starts, or move the clip before 0.
        const lo = c0.start - Math.min(c0.offset, c0.start)
        const hi = c0.start + c0.duration - MIN_CLIP_DURATION
        let ns = clamp(c0.start + dt, lo, hi)
        if (snap) {
          const hit = snapEdges([ns], targets)
          if (hit && hit.at >= lo && hit.at <= hi) {
            ns = hit.at
            guide = hit.at
          }
        }
        const d = ns - c0.start
        useEditor.getState().updateClip(c0.id, {
          start: ns,
          offset: Math.max(0, c0.offset + d),
          duration: c0.duration - d,
          ...fades,
        })
        showTip(p.clientX, p.clientY, `${formatTime(ns)}  ·  ${formatTime(c0.duration - d)}`)
      } else {
        const lo = c0.start + MIN_CLIP_DURATION
        const hi = c0.start + (srcDur - c0.offset)
        let ne = clamp(c0.start + c0.duration + dt, lo, hi)
        if (snap) {
          const hit = snapEdges([ne], targets)
          if (hit && hit.at >= lo && hit.at <= hi) {
            ne = hit.at
            guide = hit.at
          }
        }
        useEditor.getState().updateClip(c0.id, { duration: ne - c0.start, ...fades })
        showTip(p.clientX, p.clientY, `${formatTime(ne)}  ·  ${formatTime(ne - c0.start)}`)
      }
      showGuide(guide)
    },
    onEnd: finish,
    onCancel: () => {
      finish()
      revertGesture()
    },
  })
}

function fadeGesture(e: PointerEvent, lanes: HTMLElement, c0: Clip, side: 'fade-in' | 'fade-out') {
  const tDown = timeAtClientX(e.clientX)
  const finish = () => {
    delete lanes.dataset.gesture
    showTip(0, 0, null)
  }
  runDrag(e, lanes, {
    threshold: 2,
    cursor: 'ew-resize',
    autoScroll: 'x',
    onStart: () => {
      useEditor.getState().pushHistory()
      lanes.dataset.gesture = 'fade'
    },
    onMove: (p) => {
      const dt = timeAtClientX(p.clientX) - tDown
      const pps = useEditor.getState().pxPerSec
      const settle = (f: number, max: number) => {
        const v = clamp(f, 0, Math.max(0, max))
        return v * pps < 3 ? 0 : v // magnetic zero
      }
      if (side === 'fade-in') {
        const f = settle(c0.fadeIn + dt, c0.duration - c0.fadeOut)
        useEditor.getState().updateClip(c0.id, { fadeIn: f })
        showTip(p.clientX, p.clientY, `Fade in  ${f.toFixed(2)} s`)
      } else {
        const f = settle(c0.fadeOut - dt, c0.duration - c0.fadeIn)
        useEditor.getState().updateClip(c0.id, { fadeOut: f })
        showTip(p.clientX, p.clientY, `Fade out  ${f.toFixed(2)} s`)
      }
    },
    onEnd: finish,
    onCancel: () => {
      finish()
      revertGesture()
    },
  })
}

// ---------------------------------------------------------------- empty space

/** Click = seek + deselect + select track; drag = marquee select. */
function emptyGesture(e: PointerEvent, lanes: HTMLElement) {
  const s = useEditor.getState()
  const additive = e.shiftKey || e.metaKey || e.ctrlKey
  const base = additive ? s.selectedClipIds.slice() : []
  // Anchor in content coordinates so it stays put while auto-scrolling.
  const x0 = laneX(e.clientX)
  const y0 = laneY(e.clientY)
  const laneDown = laneIndexAt(e.clientY)
  let lastKey = base.slice().sort().join(',')

  const hide = () => {
    const m = view.marqueeEl
    if (m) m.style.display = 'none'
    delete lanes.dataset.gesture
  }

  runDrag(e, lanes, {
    threshold: 4,
    cursor: 'crosshair',
    autoScroll: 'xy',
    onStart: () => {
      if (view.marqueeEl) view.marqueeEl.style.display = 'block'
      lanes.dataset.gesture = 'marquee'
    },
    onMove: (p) => {
      const x1 = laneX(p.clientX)
      const y1 = Math.max(0, laneY(p.clientY))
      const l = Math.max(0, Math.min(x0, x1))
      const r = Math.max(x0, x1)
      const t = Math.min(y0, y1)
      const b = Math.max(y0, y1)
      const m = view.marqueeEl
      if (m) {
        m.style.transform = `translate(${l}px, ${t}px)`
        m.style.width = `${r - l}px`
        m.style.height = `${b - t}px`
      }
      const st = useEditor.getState()
      const { trackH } = useView.getState()
      const pps = st.pxPerSec
      const index = new Map(st.tracks.map((tr, i) => [tr.id, i]))
      const hits = new Set(base)
      for (const c of Object.values(st.clips)) {
        const idx = index.get(c.trackId)
        if (idx == null) continue
        const cl = c.start * pps
        const cr = cl + c.duration * pps
        const ct = idx * trackH + CLIP_INSET
        const cb = (idx + 1) * trackH - CLIP_INSET
        if (cr >= l && cl <= r && cb >= t && ct <= b) hits.add(c.id)
      }
      const ids = [...hits]
      const key = ids.slice().sort().join(',')
      if (key !== lastKey) {
        lastKey = key
        st.selectClips(ids)
      }
    },
    onEnd: (dragged, p) => {
      hide()
      if (dragged) return
      const st = useEditor.getState()
      seekTo(timeAtClientX(p.clientX))
      if (!additive) st.clearSelection()
      const track = st.tracks[laneDown]
      if (track) st.selectTrack(track.id)
    },
    onCancel: () => {
      hide()
      useEditor.getState().selectClips(base)
    },
  })
}
