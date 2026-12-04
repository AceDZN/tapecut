import { memo, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { useEditor } from '../../store'
import { formatTime } from '../../lib/time'
import { TILE_W, timeAtClientX, useView, view, showGuide } from './view'
import { tickSteps } from './math'
import { collectSnapTargets, runDrag, snapActive, snapEdges, type DragPointer } from './drag'
import { seekTo } from './actions'

/** Vertical layout of the ruler, px from its top. */
const LOOP_TOP = 3
const LOOP_H = 8
const LABEL_BASELINE = 20
const MINOR_TICK = 5

export function Ruler() {
  const pps = useEditor((s) => s.pxPerSec)
  const winStart = useView((s) => s.winStart)
  const winEnd = useView((s) => s.winEnd)
  const rulerH = useView((s) => s.rulerH)
  const dpr = useView((s) => s.dpr)
  const fontRev = useView((s) => s.fontRev)
  const ref = useRef<HTMLDivElement>(null)

  const k0 = Math.floor(winStart / TILE_W)
  const k1 = Math.floor(winEnd / TILE_W)
  const tiles: number[] = []
  for (let k = k0; k <= k1; k++) tiles.push(k)

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !ref.current) return
    e.preventDefault()
    if (e.shiftKey || e.altKey) drawLoop(e.nativeEvent, ref.current)
    else scrub(e.nativeEvent, ref.current)
  }

  return (
    <div className="tl-ruler" ref={ref} onPointerDown={onPointerDown}>
      {tiles.map((k) => (
        <RulerTile key={k} k={k} pps={pps} height={rulerH} dpr={dpr} fontRev={fontRev} />
      ))}
      <LoopBar />
      <div
        className="tl-playhead-head"
        ref={(el) => {
          view.playheadHeadEl = el
        }}
      />
    </div>
  )
}

// ---------------------------------------------------------------- tiles

interface TileProps {
  k: number
  pps: number
  height: number
  dpr: number
  fontRev: number
}

let rulerColors: { label: string; major: string; minor: string } | null = null
function colors() {
  if (!rulerColors) {
    const cs = getComputedStyle(document.documentElement)
    rulerColors = {
      label: cs.getPropertyValue('--text-faint').trim() || '#6a7080',
      major: 'rgba(255,255,255,0.20)',
      minor: 'rgba(255,255,255,0.09)',
    }
  }
  return rulerColors
}

const RulerTile = memo(function RulerTile({ k, pps, height, dpr, fontRev }: TileProps) {
  const ref = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    canvas.width = Math.ceil(TILE_W * dpr)
    canvas.height = Math.ceil(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, TILE_W, height)

    const { minor, ratio, precision } = tickSteps(pps)
    const x0 = k * TILE_W
    // Start a little before the tile so labels of ticks just left of it spill in.
    const iStart = Math.max(0, Math.ceil((x0 - 90) / pps / minor))
    const iEnd = Math.floor((x0 + TILE_W) / pps / minor)
    const c = colors()
    ctx.font = '500 10px "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, monospace'
    ctx.textBaseline = 'alphabetic'
    const snap = (x: number) => Math.round(x * dpr) / dpr + 0.5 / dpr

    for (let i = iStart; i <= iEnd; i++) {
      const t = i * minor
      const x = snap(t * pps - x0)
      const isMajor = i % ratio === 0
      ctx.fillStyle = isMajor ? c.major : c.minor
      if (isMajor) {
        ctx.fillRect(x - 0.5 / dpr, LOOP_TOP + LOOP_H + 2, 1 / dpr, height - (LOOP_TOP + LOOP_H + 2))
        ctx.fillStyle = c.label
        ctx.fillText(formatTime(t, { precision }), x + 4, LABEL_BASELINE)
      } else {
        ctx.fillRect(x - 0.5 / dpr, height - MINOR_TICK, 1 / dpr, MINOR_TICK)
      }
    }
  }, [k, pps, height, dpr, fontRev])

  return <canvas ref={ref} className="tl-tile" style={{ left: k * TILE_W, width: TILE_W, height }} />
})

// ---------------------------------------------------------------- loop bar

function LoopBar() {
  const loop = useEditor((s) => s.loop)
  const enabled = useEditor((s) => s.loopEnabled)
  const pps = useEditor((s) => s.pxPerSec)
  if (!loop) return null

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const edge = (e.target as HTMLElement).dataset.edge as 'start' | 'end' | undefined
    if (edge) dragLoopEdge(e.nativeEvent, e.currentTarget, edge)
    else dragLoopBody(e.nativeEvent, e.currentTarget)
  }

  return (
    <div
      className="tl-loop"
      data-enabled={enabled}
      style={{ left: loop.start * pps, width: Math.max(2, (loop.end - loop.start) * pps) }}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation()
        useEditor.getState().setLoop(null)
      }}
      title="Loop region — click to toggle, drag to move, double-click to remove"
    >
      <div className="tl-loop__edge" data-edge="start" />
      <div className="tl-loop__edge" data-edge="end" />
    </div>
  )
}

// ---------------------------------------------------------------- gestures

function snapTime(t: number, p: DragPointer, targets: number[]) {
  if (!snapActive(p)) {
    showGuide(null)
    return t
  }
  const hit = snapEdges([t], targets)
  showGuide(hit ? hit.at : null)
  return hit ? hit.at : t
}

function scrub(down: PointerEvent, el: HTMLElement) {
  const targets = collectSnapTargets().slice(2) // not the playhead itself
  targets.push(0)
  runDrag(down, el, {
    threshold: 0,
    cursor: 'pointer',
    autoScroll: 'x',
    onMove: (p) => seekTo(snapTime(timeAtClientX(p.clientX), p, targets)),
    onEnd: () => showGuide(null),
    onCancel: () => showGuide(null),
  })
}

function drawLoop(down: PointerEvent, el: HTMLElement) {
  const targets = collectSnapTargets()
  const t0 = snapTime(timeAtClientX(down.clientX), down, targets)
  const minLen = () => 4 / useEditor.getState().pxPerSec
  let drew = false
  runDrag(down, el, {
    threshold: 3,
    cursor: 'ew-resize',
    autoScroll: 'x',
    onMove: (p) => {
      const t1 = snapTime(timeAtClientX(p.clientX), p, targets)
      if (Math.abs(t1 - t0) < minLen()) return
      drew = true
      useEditor.getState().setLoop({ start: Math.min(t0, t1), end: Math.max(t0, t1) })
    },
    onEnd: () => {
      showGuide(null)
      if (drew) useEditor.getState().setLoopEnabled(true)
    },
    onCancel: () => showGuide(null),
  })
}

function dragLoopEdge(down: PointerEvent, el: HTMLElement, edge: 'start' | 'end') {
  const loop = useEditor.getState().loop
  if (!loop) return
  const fixed = edge === 'start' ? loop.end : loop.start
  const targets = collectSnapTargets()
  const original = { ...loop }
  runDrag(down, el, {
    threshold: 0,
    cursor: 'ew-resize',
    autoScroll: 'x',
    onMove: (p) => {
      const minLen = 4 / useEditor.getState().pxPerSec
      let t = snapTime(timeAtClientX(p.clientX), p, targets)
      // Crossing the other end flips which side is being dragged, which feels natural.
      if (Math.abs(t - fixed) < minLen) t = fixed + (t >= fixed ? minLen : -minLen)
      useEditor.getState().setLoop({ start: Math.min(fixed, t), end: Math.max(fixed, t) })
    },
    onEnd: () => showGuide(null),
    onCancel: () => {
      showGuide(null)
      useEditor.getState().setLoop(original)
    },
  })
}

function dragLoopBody(down: PointerEvent, el: HTMLElement) {
  const loop = useEditor.getState().loop
  if (!loop) return
  const original = { ...loop }
  const len = loop.end - loop.start
  const tDown = timeAtClientX(down.clientX)
  const targets = collectSnapTargets()
  runDrag(down, el, {
    threshold: 3,
    cursor: 'grabbing',
    autoScroll: 'x',
    onMove: (p) => {
      let start = Math.max(0, original.start + timeAtClientX(p.clientX) - tDown)
      if (snapActive(p)) {
        const hit = snapEdges([start, start + len], targets)
        if (hit) start = Math.max(0, start + hit.delta)
        showGuide(hit ? hit.at : null)
      } else showGuide(null)
      useEditor.getState().setLoop({ start, end: start + len })
    },
    onEnd: (dragged) => {
      showGuide(null)
      if (!dragged) {
        const s = useEditor.getState()
        s.setLoopEnabled(!s.loopEnabled)
      }
    },
    onCancel: () => {
      showGuide(null)
      useEditor.getState().setLoop(original)
    },
  })
}
