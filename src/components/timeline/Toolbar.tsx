import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import {
  Copy,
  Magnet,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Scissors,
  SkipBack,
  Trash,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { getProjectDuration, useEditor } from '../../store'
import { engine } from '../../audio'
import { MIN_CLIP_DURATION } from '../../types'
import { formatDb, formatTime } from '../../lib/time'
import { useFrame } from './frame'
import { LevelMeter } from './LevelMeter'
import { GainSlider } from './GainSlider'
import { ClipInspector } from './ClipInspector'
import { ppsToZoomPos, zoomBy, zoomPosToPps, zoomToFit, zoomToPps } from './view'
import {
  deleteSelected,
  duplicateSelected,
  splitAtPlayhead,
  stopOrRewind,
  toggleLoop,
  togglePlay,
  toggleSnap,
} from './actions'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl+'

export function Toolbar() {
  return (
    <div className="tl-toolbar" role="toolbar" aria-label="Timeline">
      <Transport />
      <div className="tl-toolbar__sep" />
      <EditTools />
      <div className="tl-toolbar__sep" />
      <ZoomControls />
      <div className="tl-toolbar__sep" />
      <ClipInspector />
    </div>
  )
}

// ---------------------------------------------------------------- transport

function Transport() {
  const isPlaying = useEditor((s) => s.isPlaying)
  return (
    <div className="tl-transport">
      <button
        className="tl-play"
        data-playing={isPlaying}
        onClick={togglePlay}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        data-tip={isPlaying ? 'Pause  Space' : 'Play  Space'}
      >
        {isPlaying ? <Pause fill="currentColor" strokeWidth={0} /> : <Play fill="currentColor" strokeWidth={0} />}
        <span>{isPlaying ? 'Pause' : 'Play'}</span>
      </button>
      <button
        className="icon-btn"
        onClick={stopOrRewind}
        aria-label="Stop and return to start"
        data-tip={isPlaying ? 'Stop' : 'Return to start  ↵'}
      >
        <SkipBack />
      </button>
      <TimeReadout />
    </div>
  )
}

function TimeReadout() {
  const ref = useRef<HTMLSpanElement>(null)
  const last = useRef('')
  const duration = useEditor((s) => getProjectDuration(s))
  // Text is owned imperatively (never by React) so per-frame writes can't fight reconciliation.
  const write = () => {
    const text = formatTime(engine.getTime(), { precision: 3 }).padStart(9, '0')
    if (text !== last.current && ref.current) {
      last.current = text
      ref.current.textContent = text
    }
  }
  useLayoutEffect(write, [])
  useFrame(write)
  return (
    <div className="tl-time" aria-live="off">
      <span className="tl-time__now mono" ref={ref} />
      <span className="tl-time__total mono">/ {formatTime(duration)}</span>
    </div>
  )
}

// ---------------------------------------------------------------- edit tools

function EditTools() {
  const selCount = useEditor((s) => s.selectedClipIds.length)
  const canSplit = useEditor((s) => {
    const clips = Object.values(s.clips)
    if (!clips.length) return false
    // While playing the parked playhead is stale; let the store decide at press time.
    if (s.isPlaying) return true
    const at = s.playhead
    return clips.some((c) => at > c.start + MIN_CLIP_DURATION && at < c.start + c.duration - MIN_CLIP_DURATION)
  })
  const snap = useEditor((s) => s.snapEnabled)
  const loopOn = useEditor((s) => s.loopEnabled)

  return (
    <div className="tl-group">
      <button className="icon-btn" onClick={splitAtPlayhead} disabled={!canSplit} aria-label="Split at playhead" data-tip="Split at playhead  S">
        <Scissors /><span className="tl-tool-label">Split</span>
      </button>
      <button className="icon-btn" onClick={duplicateSelected} disabled={!selCount} aria-label="Duplicate" data-tip={`Duplicate  ${MOD}D`}>
        <Copy /><span className="tl-tool-label">Duplicate</span>
      </button>
      <button className="icon-btn" onClick={deleteSelected} disabled={!selCount} aria-label="Delete" data-tip="Delete  ⌫">
        <Trash /><span className="tl-tool-label">Delete</span>
      </button>
      <div className="tl-toolbar__gap" />
      <button className="icon-btn" onClick={toggleSnap} aria-pressed={snap} aria-label="Snap" data-tip={`Snap ${snap ? 'on' : 'off'}  N · hold ${MOD.replace('+', '')} to bypass`}>
        <Magnet /><span className="tl-tool-label">Snap</span>
      </button>
      <button className="icon-btn" onClick={toggleLoop} aria-pressed={loopOn} aria-label="Loop" data-tip="Loop  L · Shift-drag ruler to set">
        <Repeat />
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- zoom

function ZoomControls() {
  const pps = useEditor((s) => s.pxPerSec)
  const pos = ppsToZoomPos(pps)
  return (
    <div className="tl-group tl-zoom">
      <button className="icon-btn" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out" data-tip="Zoom out  −">
        <ZoomOut />
      </button>
      <input
        type="range"
        className="slider tl-zoom__slider"
        min={0}
        max={1000}
        step={1}
        value={Math.round(pos * 1000)}
        style={{ '--fill': `${pos * 100}%` } as CSSProperties}
        aria-label="Zoom"
        onChange={(e) => zoomToPps(zoomPosToPps(Number(e.currentTarget.value) / 1000))}
      />
      <button className="icon-btn" onClick={() => zoomBy(1.5)} aria-label="Zoom in" data-tip="Zoom in  =">
        <ZoomIn />
      </button>
      <button className="icon-btn" onClick={zoomToFit} aria-label="Zoom to fit" data-tip="Zoom to fit  ⇧Z">
        <Maximize2 /><span className="tl-tool-label">Fit</span>
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- master

export function MasterSection() {
  const vol = useEditor((s) => s.masterVolume)
  return (
    <div className="tl-master">
      <span className="tl-master__icon" aria-hidden>
        {vol <= 0.0001 ? <VolumeX /> : <Volume2 />}
      </span>
      <div className="tl-master__stack">
        <GainSlider
          className="tl-master__slider"
          gain={vol}
          max={1.5}
          label="Master volume"
          onChange={(g) => useEditor.getState().setMasterVolume(g)}
        />
        <LevelMeter read={readMaster} orientation="horizontal" className="tl-master__meter" />
      </div>
      <span className="tl-master__db mono">{formatDb(vol)}</span>
    </div>
  )
}

const readMaster = () => engine.getMasterLevels()
