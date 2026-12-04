'use client'

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import {
  Check,
  FileAudio,
  GripVertical,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Music,
  AudioLines,
  Minus,
  Plus,
  Square,
  Undo2,
  Redo2,
  CircleAlert,
} from 'lucide-react'
import { DEMO_TRACK } from './demoTrack'
import { Wave } from './Wave'
import { previewGain, type PreviewClip as Clip } from './previewMix'
import { music, speech, waveform } from './waveform'
import './demo.css'

const SYNTH_DURATION = 36
const MIN_RANGE = 0.5
const LOADING = `Loading ${DEMO_TRACK.name}…`
const NOTES = [220, 261.63, 329.63, 293.66, 220, 196, 261.63, 293.66]
const ABOUT_NAMES = ['Sample', 'Music', 'Texture']
const ABOUT_COLORS = ['#c1a2e5', '#93d5b0', '#8cc8ee']
const COLORS = ['#93d5b0', '#c1a2e5', '#8cc8ee']
const SOURCE = waveform(
  430,
  81,
  (t) =>
    Math.min(
      1,
      0.19 +
        Math.abs(Math.sin(t * 81)) * 0.22 +
        [0.13, 0.38, 0.55, 0.71, 0.87].reduce(
          (sum, center, i) =>
            sum + Math.exp(-(((t - center) / (0.012 + (i % 3) * 0.008)) ** 2)) * (0.42 + (i % 2) * 0.25),
          0,
        ),
    ),
  0.035,
)
const CLIP_WAVES = [
  waveform(120, 34, music(0.05, 0.08, 11)),
  waveform(
    90,
    21,
    speech([
      [0, 0.38],
      [0.4, 0.98],
    ]),
  ),
  waveform(120, 8, music(0.1, 0.2, 8)),
]
const ABOUT_WAVES = [
  waveform(
    420,
    19,
    speech([
      [0, 0.2],
      [0.21, 0.43],
      [0.44, 0.71],
      [0.72, 1],
    ]),
  ),
  waveform(480, 38, music(0.02, 0.03, 28)),
  waveform(
    420,
    22,
    speech([
      [0.03, 0.15],
      [0.22, 0.34],
      [0.45, 0.49],
      [0.59, 0.68],
      [0.8, 0.91],
    ]),
  ),
]
const SOURCE_BARS = 430
// Every waveform in the file-backed demo is a slice of the measured levels of
// the real track, so what is drawn is what plays.
const fileWaves = new Map<string, number[]>()
function fileWave(offset: number, width: number, bars = Math.round((width / 100) * SOURCE_BARS)) {
  const count = Math.min(SOURCE_BARS, Math.max(6, bars))
  const key = `${offset}:${width}:${count}`
  let wave = fileWaves.get(key)
  if (!wave) {
    const levels = DEMO_TRACK.levels
    wave = []
    for (let i = 0; i < count; i++) {
      const from = ((offset + (width * i) / count) / 100) * levels.length
      const to = ((offset + (width * (i + 1)) / count) / 100) * levels.length
      const a = Math.min(levels.length - 1, Math.max(0, Math.floor(from)))
      const b = Math.min(levels.length, Math.max(a + 1, Math.ceil(to)))
      let sum = 0
      for (let j = a; j < b; j++) sum += levels[j]
      wave.push(sum / (b - a))
    }
    // Selections are dragged continuously; keep only recent slices.
    if (fileWaves.size > 200) fileWaves.clear()
    fileWaves.set(key, wave)
  }
  return wave
}
const FILE_SOURCE = fileWave(0, 100, SOURCE_BARS)
const FILE_RANGE: [number, number] = [58, 66]
const SYNTH_RANGE: [number, number] = [31, 57]
// The track is mastered close to full scale, unlike the quiet generated voices.
const FILE_PEAK_BOUNDS = [1, 1, 1]
// Three passages of the one track, cut out of order.
const INITIAL_CLIPS: Clip[] = [
  { id: 1, track: 0, left: 0, width: 28, offset: 0 },
  { id: 2, track: 1, left: 30, width: 26, offset: 46 },
  { id: 3, track: 2, left: 58, width: 40, offset: 20 },
]
const ABOUT_CLIPS: Clip[] = [
  { id: 1, track: 0, left: 0, width: 100 },
  { id: 2, track: 1, left: 0, width: 100 },
  { id: 3, track: 2, left: 0, width: 100 },
  { id: 4, track: 0, left: 35, width: 22, sample: true, offset: 31 },
]
const time = (s: number) =>
  `${Math.floor(s / 60)
    .toString()
    .padStart(2, '0')}:${(s % 60).toFixed(3).padStart(6, '0')}`
const clamp = (n: number, min = 0, max = 100) => Math.min(max, Math.max(min, n))

/** A little playable instrument, generated locally. No files or network calls. */
function sound(context: AudioContext, track: number) {
  const rate = 22050
  const buffer = context.createBuffer(1, SYNTH_DURATION * rate, rate)
  const data = buffer.getChannelData(0)
  let seed = 731 + track
  for (let i = 0; i < data.length; i++) {
    const t = i / rate
    const beat = t % 0.48
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0
    const noise = ((seed >>> 0) / 4294967296) * 2 - 1
    if (track === 0) {
      const kick = Math.sin(2 * Math.PI * (49 * beat + 3 * (1 - Math.exp(-beat * 22)))) * Math.exp(-beat * 18)
      const hat = noise * Math.exp(-(t % 0.24) * 100) * 0.12
      data[i] = (kick * 0.25 + hat) * Math.min(1, t * 2, (SYNTH_DURATION - t) * 2)
    } else if (track === 1) {
      const note = NOTES[Math.floor(t / 0.48) % NOTES.length]
      const env = Math.exp(-beat * 8) * Math.min(1, beat * 120)
      data[i] = (Math.sin(t * note * Math.PI * 2) + 0.3 * Math.sin(t * note * Math.PI * 4)) * env * 0.14
    } else {
      const env = 0.4 + 0.3 * Math.sin(t * 0.6)
      data[i] = (Math.sin(t * 110 * Math.PI * 2) + Math.sin(t * 164.81 * Math.PI * 2)) * env * 0.045
    }
  }
  return buffer
}

async function loadTrack(context: AudioContext) {
  const response = await fetch(DEMO_TRACK.src)
  if (!response.ok) throw new Error(`Could not load ${DEMO_TRACK.name}`)
  const buffer = await context.decodeAudioData(await response.arrayBuffer())
  return [buffer, buffer, buffer]
}

export function InteractiveDemo({
  variant = 'default',
  compact = false,
}: {
  variant?: 'default' | 'amber' | 'about'
  compact?: boolean
}) {
  // The about page keeps its generated instruments; everywhere else plays the real track.
  const fromFile = variant !== 'about'
  const DURATION = fromFile ? DEMO_TRACK.duration : SYNTH_DURATION
  const initialRange = fromFile ? FILE_RANGE : SYNTH_RANGE
  const sourceWave = fromFile ? FILE_SOURCE : SOURCE
  const [range, setRange] = useState<[number, number]>(initialRange)
  const baseClips = variant === 'about' ? ABOUT_CLIPS : INITIAL_CLIPS
  const [clips, setClips] = useState(baseClips)
  const [redoClip, setRedoClip] = useState<Clip | null>(null)
  const [zoom, setZoom] = useState(1)
  const [muted, setMuted] = useState<boolean[]>([false, false, false])
  const [playing, setPlaying] = useState(false)
  const [mode, setMode] = useState<'sample' | 'mix'>('sample')
  const [progress, setProgress] = useState(0)
  const [message, setMessage] = useState('')
  const [audioError, setAudioError] = useState(false)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const sourcePlayhead = useRef<HTMLSpanElement>(null)
  const mixPlayhead = useRef<HTMLSpanElement>(null)
  const zoomRef = useRef(zoom)
  useEffect(() => {
    zoomRef.current = zoom
  }, [zoom])
  const drag = useRef<{ kind: 'start' | 'end' | 'new'; anchor: number } | null>(null)
  const audio = useRef<AudioContext | null>(null)
  const buffers = useRef<AudioBuffer[]>([])
  const runStart = useRef(0)
  const progressRef = useRef(0)
  const lastPlayedRange = useRef<[number, number]>(initialRange)
  const nextId = useRef(baseClips.length + 1)
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      void audio.current?.close().catch(() => undefined)
      if (messageTimer.current) clearTimeout(messageTimer.current)
    },
    [],
  )
  useEffect(() => {
    if (!playing) return
    const context = audio.current
    if (!context) return
    const nodes: AudioBufferSourceNode[] = []
    const output = context.createGain()
    output.gain.value =
      mode === 'mix' ? previewGain(clips, muted, fromFile ? FILE_PEAK_BOUNDS : undefined) : fromFile ? 0.9 : 1
    output.connect(context.destination)
    let alive = true
    let frame = 0
    void context
      .resume()
      .then(() =>
        buffers.current.length
          ? buffers.current
          : fromFile
            ? loadTrack(context)
            : COLORS.map((_, i) => sound(context, i)),
      )
      .then((loaded) => {
        // Keep the decoded track even if this run was cancelled while it loaded.
        if (audio.current === context) buffers.current = loaded
        if (!alive) return
        setMessage((current) => (current === LOADING ? '' : current))
        const startAt = progressRef.current
        let lastReadout = -1
        runStart.current = context.currentTime - startAt
        const stopAt = mode === 'sample' ? (range[1] / 100) * DURATION : DURATION
        const schedule = (voice: number, offset: number, start: number, length: number, lane: number) => {
          if ((lane >= 0 && muted[lane]) || length <= 0) return
          const elapsed = Math.max(0, startAt - start)
          const remaining = Math.min(length - elapsed, DURATION - offset - elapsed)
          if (remaining <= 0) return
          const source = context.createBufferSource()
          source.buffer = buffers.current[voice]
          source.connect(output)
          source.start(context.currentTime + Math.max(0, start - startAt), offset + elapsed, remaining)
          nodes.push(source)
        }
        if (mode === 'sample') schedule(1, 0, 0, stopAt, -1)
        else
          clips.forEach((clip) =>
            schedule(
              clip.sample ? 1 : clip.track,
              ((clip.offset ?? 0) / 100) * DURATION,
              (clip.left / 100) * DURATION,
              (clip.width / 100) * DURATION,
              clip.track,
            ),
          )
        const tick = () => {
          const now = Math.min(stopAt, context.currentTime - runStart.current)
          progressRef.current = now
          // Move the needle at display speed without re-rendering every waveform.
          if (mode === 'sample' && sourcePlayhead.current)
            sourcePlayhead.current.style.left = `${(now / DURATION) * 100}%`
          if (mode === 'mix' && mixPlayhead.current)
            mixPlayhead.current.style.left = `calc(var(--demo-track-header) + (100% - var(--demo-track-header)) * ${(now / DURATION) * zoomRef.current})`
          if (now - lastReadout >= 0.1 || now >= stopAt) {
            lastReadout = now
            setProgress(now)
          }
          if (now >= stopAt) {
            setPlaying(false)
            progressRef.current = 0
            return
          }
          frame = requestAnimationFrame(tick)
        }
        tick()
      })
      .catch(() => {
        setAudioError(true)
        setMessage('Your browser could not start audio. Try the full editor.')
        setPlaying(false)
      })
    return () => {
      alive = false
      cancelAnimationFrame(frame)
      nodes.forEach((node) => {
        try {
          node.stop()
        } catch {
          /* already ended */
        }
        node.disconnect()
      })
      output.disconnect()
    }
  }, [playing, mode, muted, clips, range, fromFile, DURATION])

  function play(nextMode: 'sample' | 'mix') {
    if (playing && mode === nextMode) {
      setPlaying(false)
      return
    }
    try {
      if (!audio.current || audio.current.state === 'closed') {
        audio.current = new AudioContext()
        buffers.current = []
      }
      setAudioError(false)
      setMessage(fromFile && !buffers.current.length ? LOADING : '')
      const start = nextMode === 'sample' ? (range[0] / 100) * DURATION : 0
      const end = nextMode === 'sample' ? (range[1] / 100) * DURATION : DURATION
      const sameRange = lastPlayedRange.current[0] === range[0] && lastPlayedRange.current[1] === range[1]
      const resume =
        mode === nextMode &&
        (nextMode === 'mix' || sameRange) &&
        progressRef.current >= start &&
        progressRef.current < end
      if (!resume) progressRef.current = start
      lastPlayedRange.current = range
      setMode(nextMode)
      setPlaying(true)
    } catch {
      setAudioError(true)
      setMessage('Audio is unavailable in this browser. You can still try selecting and arranging.')
    }
  }
  function announce(text: string) {
    setAudioError(false)
    setMessage(text)
    if (messageTimer.current) clearTimeout(messageTimer.current)
    messageTimer.current = setTimeout(() => setMessage(''), 3500)
  }
  function add(track = variant === 'about' ? 0 : 1, position?: number) {
    setRedoClip(null)
    const width = range[1] - range[0]
    const left = clamp(position ?? Math.min(100 - width, 8 + (clips.length - 2) * 13), 0, 100 - width)
    const clip = { id: nextId.current++, track, left, width, sample: true, offset: range[0] }
    setClips((current) => [...current.slice(-8), clip])
    const trackName = variant === 'about' ? ABOUT_NAMES[track] : String.fromCharCode(65 + track)
    announce(`Sample added to track ${trackName}. Hit play to hear your mix.`)
  }
  function startSelect(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const x = clamp(((event.clientX - bounds.left) / bounds.width) * 100)
    const edge = (event.target as HTMLElement).closest<HTMLElement>('[data-edge]')?.dataset.edge
    const anchor = edge ? x : clamp(x, 0, 98)
    drag.current = { kind: edge === 'start' || edge === 'end' ? edge : 'new', anchor }
    event.currentTarget.setPointerCapture(event.pointerId)
    if (!edge) setRange([anchor, Math.min(100, anchor + 2)])
    setPlaying(false)
  }
  function moveSelect(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || !stage.current) return
    const bounds = stage.current.getBoundingClientRect()
    const x = clamp(((event.clientX - bounds.left) / bounds.width) * 100)
    const { kind, anchor } = drag.current
    setRange((previous) => {
      if (kind === 'start') return [Math.min(x, previous[1] - MIN_RANGE), previous[1]]
      if (kind === 'end') return [previous[0], Math.max(x, previous[0] + MIN_RANGE)]
      const start = Math.min(anchor, x, 100 - MIN_RANGE)
      return [start, Math.max(start + MIN_RANGE, anchor, x)]
    })
  }
  const width = range[1] - range[0]
  return (
    <div
      className={`demo demo--${variant}${compact ? ' demo--compact' : ''}`}
      aria-label="Interactive Tapecut preview"
    >
      <div className="demo-sampler">
        <div className="demo-file">
          <FileAudio size={24} />
          <strong>{variant === 'about' ? 'THE SAMPLE' : DEMO_TRACK.name}</strong>
          <button
            type="button"
            className="demo-icon demo-file__play"
            aria-label={playing && mode === 'sample' ? 'Pause sample preview' : 'Play sample preview'}
            onClick={() => play('sample')}
          >
            {playing && mode === 'sample' ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <span className="demo-file__time">
            {variant === 'about' ? (
              <>
                <span className="demo-sample-time">IN {time((range[0] / 100) * DURATION)}</span>
                <span className="demo-sample-time">OUT {time((range[1] / 100) * DURATION)}</span>
              </>
            ) : (
              <>
                <span>{time(progress)} / </span>
                {time(DURATION)}
              </>
            )}
          </span>
        </div>
        <div
          ref={stage}
          className="demo-source"
          onPointerDown={startSelect}
          onPointerMove={moveSelect}
          onPointerUp={() => {
            drag.current = null
          }}
          onPointerCancel={() => {
            drag.current = null
          }}
          aria-label="Drag across the waveform to select a sample"
        >
          <Wave values={sourceWave} className="demo-source__wave" />
          <div className="demo-selection" style={{ left: `${range[0]}%`, width: `${width}%` }}>
            <div className="demo-selection__crop">
              <Wave
                values={sourceWave}
                style={{ left: `${(-range[0] * 100) / width}%`, width: `${10000 / width}%` }}
              />
            </div>
            {(['start', 'end'] as const).map((edge, i) => (
              <button
                key={edge}
                type="button"
                data-edge={edge}
                className={`demo-handle demo-handle--${edge}`}
                aria-label={`Sample ${edge}`}
                role="slider"
                aria-orientation="horizontal"
                aria-valuemin={0}
                aria-valuemax={DURATION}
                aria-valuenow={Number(((range[i] / 100) * DURATION).toFixed(2))}
                aria-valuetext={time((range[i] / 100) * DURATION)}
                onKeyDown={(event) => {
                  if (
                    ![
                      'ArrowLeft',
                      'ArrowRight',
                      'ArrowUp',
                      'ArrowDown',
                      'Home',
                      'End',
                      'PageUp',
                      'PageDown',
                    ].includes(event.key)
                  )
                    return
                  event.preventDefault()
                  const positive = ['ArrowRight', 'ArrowUp', 'PageUp'].includes(event.key)
                  const step =
                    (positive ? 1 : -1) * (event.key.startsWith('Page') ? 10 : event.shiftKey ? 5 : 1)
                  setRange((previous) => {
                    if (event.key === 'Home')
                      return edge === 'start' ? [0, previous[1]] : [previous[0], previous[0] + MIN_RANGE]
                    if (event.key === 'End')
                      return edge === 'start' ? [previous[1] - MIN_RANGE, previous[1]] : [previous[0], 100]
                    return edge === 'start'
                      ? [clamp(previous[0] + step, 0, previous[1] - MIN_RANGE), previous[1]]
                      : [previous[0], clamp(previous[1] + step, previous[0] + MIN_RANGE, 100)]
                  })
                  setPlaying(false)
                }}
              />
            ))}
          </div>
          {playing && mode === 'sample' && (
            <span
              ref={sourcePlayhead}
              className="demo-source__playhead"
              style={{ left: `${(progress / DURATION) * 100}%` }}
            />
          )}
        </div>
        <div className="demo-transport">
          <div className="demo-transport__buttons">
            <button
              type="button"
              className="demo-icon"
              aria-label={playing && mode === 'sample' ? 'Pause sample preview' : 'Play sample preview'}
              onClick={() => play('sample')}
            >
              {playing && mode === 'sample' ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            </button>
            <button
              type="button"
              className="demo-icon demo-skip"
              aria-label="Return to sample start"
              onClick={() => {
                setPlaying(false)
                setProgress((range[0] / 100) * DURATION)
                progressRef.current = (range[0] / 100) * DURATION
              }}
            >
              <SkipBack size={16} />
            </button>
            <button
              type="button"
              className="demo-icon demo-skip"
              aria-label="Go to sample end"
              onClick={() => {
                setPlaying(false)
                setProgress((range[1] / 100) * DURATION)
                progressRef.current = (range[1] / 100) * DURATION
              }}
            >
              <SkipForward size={16} />
            </button>
          </div>
          <span className="demo-range">
            {time((range[0] / 100) * DURATION)} <span>–</span> {time((range[1] / 100) * DURATION)}
          </span>
          <button
            type="button"
            className="demo-icon"
            aria-label="Reset demo"
            title="Reset demo"
            onClick={() => {
              setClips(baseClips)
              setRedoClip(null)
              setZoom(1)
              setRange(initialRange)
              setMuted([false, false, false])
              setPlaying(false)
              setProgress(0)
              progressRef.current = 0
              announce('A fresh start. Make it yours.')
            }}
          >
            <RotateCcw size={17} />
          </button>
          <Scissors className="demo-scissors" size={19} />
        </div>
      </div>
      <div className="demo-bridge">
        <button
          type="button"
          className="demo-drag"
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData('application/x-tapecut-demo', 'sample')
            event.dataTransfer.effectAllowed = 'copy'
          }}
          onClick={() => add()}
        >
          <GripVertical size={20} />
          {variant === 'about' && <Wave values={CLIP_WAVES[1]} className="demo-drag__wave" />}Drag to timeline
        </button>
        <svg className="demo-arrow" viewBox="0 0 110 110" aria-hidden="true">
          <path d="M30 4C82 22 92 57 69 94m-11-15 10 18 20-10" />
        </svg>
      </div>
      <div className="demo-timeline">
        {variant === 'about' && (
          <div className="demo-about-tools">
            <button
              type="button"
              className="demo-icon"
              aria-label={playing && mode === 'mix' ? 'Pause demo mix' : 'Play demo mix'}
              onClick={() => play('mix')}
            >
              {playing && mode === 'mix' ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            </button>
            <button
              type="button"
              className="demo-icon"
              aria-label="Stop demo mix"
              onClick={() => {
                setPlaying(false)
                setProgress(0)
                progressRef.current = 0
              }}
            >
              <Square size={13} fill="currentColor" />
            </button>
            <span className="demo-about-tools__time">{time(progress)}</span>
            <i />
            <button
              type="button"
              className="demo-icon"
              aria-label="Undo last sample"
              disabled={clips.length <= baseClips.length}
              onClick={() => {
                setRedoClip(clips[clips.length - 1])
                setClips((current) => current.slice(0, -1))
              }}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              className="demo-icon"
              aria-label="Redo sample"
              disabled={!redoClip}
              onClick={() => {
                if (redoClip) {
                  setClips((current) => [...current, redoClip])
                  setRedoClip(null)
                }
              }}
            >
              <Redo2 />
            </button>
            <div className="demo-about-tools__zoom">
              <button
                type="button"
                className="demo-icon"
                aria-label="Zoom demo out"
                disabled={zoom <= 1}
                onClick={() => setZoom((current) => Math.max(1, current - 0.5))}
              >
                <Minus />
              </button>
              <input
                type="range"
                min="1"
                max="3"
                step=".1"
                value={zoom}
                onChange={(event) => setZoom(Number(event.currentTarget.value))}
                aria-label="Demo timeline zoom"
              />
              <button
                type="button"
                className="demo-icon"
                aria-label="Zoom demo in"
                disabled={zoom >= 3}
                onClick={() => setZoom((current) => Math.min(3, current + 0.5))}
              >
                <Plus />
              </button>
            </div>
          </div>
        )}
        <div className="demo-ruler">
          {variant !== 'about' ? (
            <button
              type="button"
              className="demo-mix-play demo-icon"
              aria-label={playing && mode === 'mix' ? 'Pause demo mix' : 'Play demo mix'}
              onClick={() => play('mix')}
            >
              {playing && mode === 'mix' ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            </button>
          ) : (
            <span className="demo-ruler__spacer" />
          )}
          <div className="demo-ruler__ticks">
            {Array.from({ length: 5 }, (_, i) => time((i * DURATION) / 4 / zoom).slice(0, 5)).map((t, i) => (
              <span key={i}>{t}</span>
            ))}
          </div>
        </div>
        <div className="demo-tracks">
          {(variant === 'about' ? ABOUT_COLORS : COLORS).map((color, index) => {
            const TrackIcon = [Music, Music, AudioLines][index]
            return (
              <div
                key={color}
                className={`demo-track${dragOver === index ? ' demo-track--over' : ''}${muted[index] ? ' demo-track--muted' : ''}`}
                style={{ '--track-color': color } as CSSProperties}
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes('application/x-tapecut-demo')) {
                    event.preventDefault()
                    setDragOver(index)
                  }
                }}
                onDragLeave={() => setDragOver(null)}
                onDrop={(event) => {
                  if (!event.dataTransfer.types.includes('application/x-tapecut-demo')) return
                  event.preventDefault()
                  const bounds = event.currentTarget.querySelector('.demo-lane')!.getBoundingClientRect()
                  add(index, (((event.clientX - bounds.left) / bounds.width) * 100) / zoom)
                  setDragOver(null)
                }}
              >
                <div className="demo-track__head">
                  {variant === 'about' ? (
                    <>
                      <TrackIcon size={19} />
                      <strong>{ABOUT_NAMES[index]}</strong>
                    </>
                  ) : (
                    <span>{String.fromCharCode(65 + index)}</span>
                  )}
                  <button
                    type="button"
                    className="demo-icon"
                    aria-label={`${muted[index] ? 'Unmute' : 'Mute'} demo track ${variant === 'about' ? ABOUT_NAMES[index] : String.fromCharCode(65 + index)}`}
                    aria-pressed={muted[index]}
                    onClick={() =>
                      setMuted((current) => current.map((value, i) => (i === index ? !value : value)))
                    }
                  >
                    {muted[index] ? <VolumeX size={16} /> : <Volume2 size={16} />}
                  </button>
                </div>
                <div className="demo-lane">
                  <div className="demo-lane-content" style={{ transform: `scaleX(${zoom})` }}>
                    {clips
                      .filter((clip) => clip.track === index)
                      .map((clip) => (
                        <div
                          key={clip.id}
                          className={`demo-clip${clip.sample ? ' demo-clip--sample' : ''}`}
                          style={{ left: `${clip.left}%`, width: `${clip.width}%` }}
                        >
                          <Wave
                            values={
                              fromFile
                                ? fileWave(clip.offset ?? 0, clip.width)
                                : clip.sample
                                  ? CLIP_WAVES[1]
                                  : ABOUT_WAVES[index]
                            }
                          />
                        </div>
                      ))}
                  </div>
                </div>
              </div>
            )
          })}
          <span
            ref={mixPlayhead}
            className="demo-playhead"
            style={{
              left: `calc(var(--demo-track-header) + (100% - var(--demo-track-header)) * ${(playing && mode === 'mix' ? progress / DURATION : 0.08) * zoom})`,
            }}
          />
        </div>
      </div>
      <p className={`demo-status${audioError ? ' demo-status--error' : ''}`} role="status">
        {message ? (
          <>
            {audioError ? <CircleAlert size={13} /> : <Check size={13} />}
            {message}
          </>
        ) : (
          <>
            <span className="demo-status__dot" />
            Try it. Drag a selection, add a sample, press play.
          </>
        )}
      </p>
    </div>
  )
}
