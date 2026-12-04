import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { isTrackAudible, useEditor } from '../../store'
import type { Source } from '../../types'
import { drawWaveform } from '../../audio'
import { formatDb } from '../../lib/time'
import { CLIP_HEAD_H, CLIP_INSET, TILE_W, useView } from './view'

export function ClipLayer() {
  const ids = useEditor(useShallow((s) => Object.keys(s.clips)))
  return (
    <>
      {ids.map((id) => (
        <Clip key={id} id={id} />
      ))}
    </>
  )
}

const Clip = memo(function Clip({ id }: { id: string }) {
  const clip = useEditor((s) => s.clips[id])
  const selected = useEditor((s) => s.selectedClipIds.includes(id))
  const track = useEditor(
    useShallow((s) => {
      const c = s.clips[id]
      const index = c ? s.tracks.findIndex((t) => t.id === c.trackId) : -1
      const t = s.tracks[index]
      return { index, color: t?.color ?? '#888', audible: t ? isTrackAudible(t, s.tracks) : true }
    }),
  )
  const source = useEditor((s) => (clip ? s.sources[clip.sourceId] : undefined))
  const pps = useEditor((s) => s.pxPerSec)
  const trackH = useView((s) => s.trackH)
  const winStart = useView((s) => s.winStart)
  const winEnd = useView((s) => s.winEnd)
  const dpr = useView((s) => s.dpr)

  if (!clip || track.index < 0) return null

  const left = clip.start * pps
  const width = Math.max(1, clip.duration * pps)
  const height = trackH - CLIP_INSET * 2
  const waveH = height - CLIP_HEAD_H
  const offsetPx = clip.offset * pps

  // Waveform tiles are anchored to SOURCE time, so moving or left-trimming a
  // clip only slides them; they redraw only on zoom / gain / size changes.
  const tiles: number[] = []
  if (source) {
    const origin = left - offsetPx
    const visL = Math.max(left, winStart)
    const visR = Math.min(left + width, winEnd)
    if (visR > visL) {
      const kA = Math.max(0, Math.floor((visL - origin) / TILE_W))
      const kB = Math.floor((visR - origin - 0.001) / TILE_W)
      for (let k = kA; k <= kB; k++) tiles.push(k)
    }
  }

  const fadeInPx = clip.fadeIn * pps
  const fadeOutPx = clip.fadeOut * pps
  const zone = Math.min(8, width / 4)
  const showFadeHandles = width >= 28
  const gainOff = Math.abs(clip.gain - 1) > 0.001

  return (
    <div
      className="tl-clip"
      data-clip-id={id}
      data-selected={selected || undefined}
      data-muted={!track.audible || undefined}
      data-narrow={width < 36 || undefined}
      style={
        {
          left,
          top: track.index * trackH + CLIP_INSET,
          width,
          height,
          '--c': track.color,
        } as CSSProperties
      }
    >
      <div className="tl-clip__wave" style={{ top: CLIP_HEAD_H, height: waveH }}>
        {source &&
          tiles.map((k) => (
            <WaveTile
              key={k}
              source={source}
              k={k}
              x={k * TILE_W - offsetPx}
              pps={pps}
              gain={clip.gain}
              color={track.color}
              height={waveH}
              dpr={dpr}
            />
          ))}
      </div>

      <div className="tl-clip__head">
        <span className="tl-clip__name">{clip.name}</span>
        {gainOff && <span className="tl-clip__gain mono">{formatDb(clip.gain)}</span>}
      </div>

      {fadeInPx > 0.5 && <Fade side="in" width={fadeInPx} />}
      {fadeOutPx > 0.5 && <Fade side="out" width={fadeOutPx} />}

      <div className="tl-clip__trim" data-zone="trim-start" style={{ left: 0, width: zone }} />
      <div className="tl-clip__trim" data-zone="trim-end" style={{ right: 0, width: zone }} />

      {showFadeHandles && (
        <>
          <div
            className="tl-clip__fade-h"
            data-zone="fade-in"
            data-active={fadeInPx > 0.5 || undefined}
            style={{ left: Math.min(Math.max(fadeInPx, 7), width - 7) }}
            title="Drag to fade in · double-click to reset"
          />
          <div
            className="tl-clip__fade-h"
            data-zone="fade-out"
            data-active={fadeOutPx > 0.5 || undefined}
            style={{ left: Math.max(Math.min(width - fadeOutPx, width - 7), 7) }}
            title="Drag to fade out · double-click to reset"
          />
        </>
      )}
    </div>
  )
})

function Fade({ side, width }: { side: 'in' | 'out'; width: number }) {
  const shade = side === 'in' ? 'M0 0 L100 0 L0 100 Z' : 'M0 0 L100 0 L100 100 Z'
  const line = side === 'in' ? 'M0 100 L100 0' : 'M0 0 L100 100'
  return (
    <svg
      className="tl-fade"
      data-side={side}
      style={{ width }}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden
    >
      <path d={shade} className="tl-fade__shade" />
      <path d={line} className="tl-fade__line" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

interface TileProps {
  source: Source
  k: number
  x: number
  pps: number
  gain: number
  color: string
  height: number
  dpr: number
}

const WaveTile = memo(function WaveTile({ source, k, x, pps, gain, color, height, dpr }: TileProps) {
  const ref = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const w = Math.ceil(TILE_W * dpr)
    const h = Math.max(1, Math.ceil(height * dpr))
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const t0 = (k * TILE_W) / pps
    if (t0 >= source.duration) return
    const dur = Math.min(TILE_W / pps, source.duration - t0)
    drawWaveform(ctx, source, { offset: t0, duration: dur, x: 0, y: 0, width: dur * pps, height, color, gain })
  }, [source, k, pps, gain, color, height, dpr])

  return <canvas ref={ref} className="tl-tile" style={{ left: x, width: TILE_W, height }} />
})
