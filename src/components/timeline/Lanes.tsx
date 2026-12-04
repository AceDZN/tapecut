import { memo, useLayoutEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { isTrackAudible, useEditor } from '../../store'
import { useView, view } from './view'
import { ClipLayer } from './Clip'
import { onLanesDoubleClick, onLanesPointerDown } from './laneGestures'
import { onLanesDragLeave, onLanesDragOver, onLanesDrop } from './dropTarget'

export function Lanes() {
  const ref = useRef<HTMLDivElement>(null)
  const nTracks = useEditor((s) => s.tracks.length)
  const trackH = useView((s) => s.trackH)

  useLayoutEffect(() => {
    view.lanesEl = ref.current
    return () => {
      view.lanesEl = null
    }
  }, [])

  return (
    <div
      ref={ref}
      className="tl-lanes"
      style={{ minHeight: (nTracks + 1) * trackH }}
      onPointerDown={onLanesPointerDown}
      onDoubleClick={onLanesDoubleClick}
      onDragOver={onLanesDragOver}
      onDragLeave={onLanesDragLeave}
      onDrop={onLanesDrop}
    >
      <LaneRows />
      <LoopBand />
      <ClipLayer />
      <div className="tl-ghost" ref={(el) => void (view.ghostEl = el)} />
      <div className="tl-marquee" ref={(el) => void (view.marqueeEl = el)} />
      <div className="tl-guide" ref={(el) => void (view.guideEl = el)} />
      <div className="tl-playhead" ref={(el) => void (view.playheadEl = el)} />
      <div className="tl-tip mono" ref={(el) => void (view.tipEl = el)} />
    </div>
  )
}

function LaneRows() {
  const ids = useEditor(useShallow((s) => s.tracks.map((t) => t.id)))
  return (
    <div className="tl-lane-rows" aria-hidden>
      {ids.map((id) => (
        <LaneRow key={id} id={id} />
      ))}
    </div>
  )
}

const LaneRow = memo(function LaneRow({ id }: { id: string }) {
  const selected = useEditor((s) => s.selectedTrackId === id)
  const audible = useEditor((s) => {
    const t = s.tracks.find((x) => x.id === id)
    return t ? isTrackAudible(t, s.tracks) : true
  })
  return <div className="tl-lane" data-selected={selected} data-audible={audible} />
})

function LoopBand() {
  const loop = useEditor((s) => s.loop)
  const enabled = useEditor((s) => s.loopEnabled)
  const pps = useEditor((s) => s.pxPerSec)
  if (!loop || !enabled) return null
  return <div className="tl-loop-band" style={{ left: loop.start * pps, width: (loop.end - loop.start) * pps }} />
}
