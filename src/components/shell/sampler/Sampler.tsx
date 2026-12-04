import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowRight,
  Check,
  Film,
  GripVertical,
  Link2,
  LoaderCircle,
  Maximize2,
  Music,
  Play,
  Plus,
  Repeat,
  Sparkles,
  ScanSearch,
  Square,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { engine } from '../../../audio'
import { useEditor } from '../../../store'
import type { Source, TimeRange } from '../../../types'
import { formatTime } from '../../../lib/time'
import { beginSourceDrag, endSourceDrag } from '../dnd'
import { openFilePicker } from '../files'
import { MOD, SHIFT, readLocal, writeLocal } from '../platform'
import { loadDemoProject } from '../demo'
import { samplerActions, useShell } from '../shellStore'
import { Minimap } from './Minimap'
import { WaveStage } from './WaveStage'
import { clampView, fitRange, readoutPrecision, sameView, zoomAround, type View } from './view'

const LOOP_KEY = 'tapecut.sampler.loop'
const RESTART_DEBOUNCE_MS = 140

const subscribePreview = (cb: () => void) => engine.onPreviewChange(cb)

function usePreviewing(sourceId: string) {
  return useSyncExternalStore(subscribePreview, () => engine.getPreviewSourceId() === sourceId)
}

function baseName(name: string) {
  return name.replace(/\.[^.]+$/, '')
}

function channelLabel(n: number) {
  if (n === 1) return 'Mono'
  if (n === 2) return 'Stereo'
  return `${n} ch`
}

/** Exact-looking time span: "4.215s" when short, "1:04.21" when long. */
function formatLength(len: number) {
  return len < 60 ? `${len.toFixed(3)}s` : formatTime(len, { precision: 2 })
}

// ---------------------------------------------------------------- panel

export function Sampler() {
  const activeId = useEditor((s) => s.activeSourceId)
  const source = useEditor((s) => (s.activeSourceId ? s.sources[s.activeSourceId] : undefined))
  const hasSources = useEditor((s) => s.sourceOrder.length > 0)
  const firstJob = useEditor((s) => s.importJobs[0])
  const jobCount = useEditor((s) => s.importJobs.length)
  const hydrated = useEditor((s) => s.hydrated)

  let body
  if (source) body = <SamplerEditor key={source.id} source={source} />
  else if (!hydrated) body = <SamplerRestoring jobCount={jobCount} />
  else if (firstJob) body = <SamplerImporting name={firstJob.name} progress={firstJob.progress} more={jobCount - 1} />
  else if (hasSources) body = <SamplerPick />
  else body = <SamplerEmpty />

  return (
    <section className="sh-sampler" aria-label="Sampler" data-source={activeId ?? undefined}>
      {body}
    </section>
  )
}

function SamplerEmpty() {
  const [loadingDemo, setLoadingDemo] = useState(false)
  const tryDemo = async () => {
    setLoadingDemo(true)
    try {
      await loadDemoProject()
    } catch {
      useEditor.getState().toast('Couldn’t open the demo', 'error', 'Try importing an audio file from your device.')
    } finally {
      setLoadingDemo(false)
    }
  }
  return (
    <div className="sh-sampler__center sh-sampler__welcome">
      {/* The whole zone opens the file picker; its two buttons are the keyboard-reachable actions. */}
      <div className="sh-dropzone" onClick={openFilePicker}>
        <span className="sh-dropzone__icon">
          <Upload aria-hidden="true" />
        </span>
        <span className="sh-dropzone__title">Drop audio or video files</span>
        <span className="sh-dropzone__formats">MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WebM…</span>
        <span className="sh-dropzone__actions">
          <button
            type="button"
            className="btn btn--primary btn--lg sh-dropzone__cta"
            onClick={(e) => {
              e.stopPropagation()
              openFilePicker()
            }}
          >
            Browse files
            <kbd className="kbd sh-kbd--on-accent">{MOD}O</kbd>
          </button>
          <button
            type="button"
            className="btn btn--lg sh-dropzone__link"
            onClick={(e) => {
              e.stopPropagation()
              useShell.getState().openLinkImport()
            }}
          >
            <Link2 aria-hidden="true" />
            Import from link
            <kbd className="kbd">{SHIFT}{MOD}L</kbd>
          </button>
        </span>
        <span className="sh-steps" aria-label="How it works">
          <span className="sh-steps__item">
            <span className="sh-steps__n">1</span>Import a file
          </span>
          <ArrowRight className="sh-steps__arrow" aria-hidden="true" />
          <span className="sh-steps__item">
            <span className="sh-steps__n">2</span>Drag to select a sample
          </span>
          <ArrowRight className="sh-steps__arrow" aria-hidden="true" />
          <span className="sh-steps__item">
            <span className="sh-steps__n">3</span>Add it to the timeline
          </span>
        </span>
      </div>
      <button type="button" className="sh-demo-btn" onClick={() => void tryDemo()} disabled={loadingDemo}>
        {loadingDemo ? <LoaderCircle className="sh-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
        {loadingDemo ? 'Loading your demo…' : 'No file handy? Try a demo project'}
        {!loadingDemo && <ArrowRight aria-hidden="true" />}
      </button>
    </div>
  )
}

function SamplerRestoring({ jobCount }: { jobCount: number }) {
  return (
    <div className="sh-sampler__center sh-sampler__quiet" aria-busy="true">
      <LoaderCircle className="sh-spin" aria-hidden="true" />
      <span>{jobCount > 0 ? `Restoring your last session (${jobCount} ${jobCount === 1 ? 'file' : 'files'})…` : 'Restoring your last session…'}</span>
    </div>
  )
}

function SamplerImporting({ name, progress, more }: { name: string; progress: number | null; more: number }) {
  return (
    <div className="sh-sampler__center sh-sampler__quiet" aria-busy="true">
      <LoaderCircle className="sh-spin" aria-hidden="true" />
      <span className="sh-sampler__importing-name" title={name}>
        Importing {name}
        {more > 0 && <span className="sh-dim"> and {more} more</span>}
      </span>
      <span className="sh-progress sh-progress--wide" data-indeterminate={progress == null || undefined}>
        <span className="sh-progress__fill" style={progress == null ? undefined : { transform: `scaleX(${progress})` }} />
      </span>
    </div>
  )
}

function SamplerPick() {
  return (
    <div className="sh-sampler__center sh-sampler__quiet">
      <span>Pick a file from the media list to start cutting.</span>
    </div>
  )
}

// --------------------------------------------------------------- editor

function SamplerEditor({ source }: { source: Source }) {
  const selection = useEditor((s) => s.sourceSelection)
  const setSelection = useEditor((s) => s.setSourceSelection)
  const total = source.duration

  const [view, setViewState] = useState<View>(() =>
    selection ? fitRange(selection, total) : { start: 0, dur: total },
  )
  const viewRef = useRef(view)
  const setView = useCallback(
    (v: View) => {
      const next = clampView(v, total)
      if (sameView(next, viewRef.current)) return
      viewRef.current = next
      setViewState(next)
    },
    [total],
  )

  const [cue, setCue] = useState<number | null>(null)
  const [loop, setLoopState] = useState<boolean>(() => readLocal(LOOP_KEY, false))
  const setLoop = (v: boolean) => {
    setLoopState(v)
    writeLocal(LOOP_KEY, v)
  }
  const previewing = usePreviewing(source.id)
  const draggingRef = useRef(false)
  const stagePlayhead = useRef<HTMLDivElement>(null)
  const miniPlayhead = useRef<HTMLDivElement>(null)

  // ------------------------------------------------------------ preview
  const rangeRef = useRef<{ range: TimeRange | null; loop: boolean }>({ range: null, loop })
  const previewRange: TimeRange | null = selection ?? (cue != null && cue < total ? { start: cue, end: total } : null)
  rangeRef.current = { range: previewRange, loop }

  const startPreview = useCallback(() => {
    const { range, loop } = rangeRef.current
    engine.previewSource(source.id, range, { loop })
  }, [source.id])

  const togglePreview = useCallback(() => {
    if (engine.getPreviewSourceId() === source.id) engine.stopPreview()
    else startPreview()
  }, [source.id, startPreview])

  // Restart a running preview (debounced) when what it should play changes,
  // so a loop can be fine-tuned by ear while it plays.
  const prevKey = useRef('')
  const restartKey = `${previewRange?.start ?? ''}|${previewRange?.end ?? ''}|${loop}`
  useEffect(() => {
    if (prevKey.current === restartKey) return
    const first = prevKey.current === ''
    prevKey.current = restartKey
    if (first || engine.getPreviewSourceId() !== source.id) return
    const id = setTimeout(startPreview, RESTART_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [restartKey, source.id, startPreview])

  // Leaving this source (switching, removing) ends its audition.
  useEffect(
    () => () => {
      if (engine.getPreviewSourceId() === source.id) engine.stopPreview()
    },
    [source.id],
  )

  // Playhead line(s): positioned per frame via transform, never React state.
  useEffect(() => {
    const stageEl = stagePlayhead.current
    const miniEl = miniPlayhead.current
    if (!previewing) {
      if (stageEl) stageEl.hidden = true
      if (miniEl) miniEl.hidden = true
      return
    }
    let raf = 0
    let wasVisible = false
    const frame = () => {
      raf = requestAnimationFrame(frame)
      const t = engine.getPreviewTime()
      if (t == null || engine.getPreviewSourceId() !== source.id) {
        if (stageEl) stageEl.hidden = true
        if (miniEl) miniEl.hidden = true
        return
      }
      const v = viewRef.current
      if (stageEl?.parentElement) {
        const w = stageEl.parentElement.clientWidth
        const x = ((t - v.start) / v.dur) * w
        const visible = x >= 0 && x <= w
        stageEl.hidden = !visible
        if (visible) stageEl.style.transform = `translateX(${x}px)`
        // Page the view along when playback runs off the right edge (unless the user is mid-gesture).
        if (!visible && wasVisible && x > w && !draggingRef.current) {
          setView({ start: t - v.dur * 0.05, dur: v.dur })
        }
        wasVisible = visible
      }
      if (miniEl?.parentElement) {
        const w = miniEl.parentElement.clientWidth
        miniEl.hidden = false
        miniEl.style.transform = `translateX(${(t / total) * w}px)`
      }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [previewing, source.id, total, setView])

  // Bring an externally set selection (e.g. "reveal clip in sampler") into view.
  useEffect(() => {
    if (!selection || draggingRef.current) return
    const v = viewRef.current
    if (selection.start < v.start || selection.end > v.start + v.dur) setView(fitRange(selection, total))
  }, [selection, total, setView])

  // ---------------------------------------------------------------- add
  const [justAdded, setJustAdded] = useState(false)
  useEffect(() => {
    if (!justAdded) return
    const id = setTimeout(() => setJustAdded(false), 1100)
    return () => clearTimeout(id)
  }, [justAdded])

  const addToTimeline = useCallback(() => {
    const st = useEditor.getState()
    const range = st.sourceSelection
    const clip = st.addClipFromSource(source.id, { range, start: engine.getTime() })
    if (!clip) return
    const track = useEditor.getState().tracks.find((t) => t.id === clip.trackId)
    st.toast(
      `Added ${formatTime(clip.duration)} to ${track?.name ?? 'the timeline'}`,
      'success',
      `${range ? 'Selection' : 'Whole file'} placed at ${formatTime(clip.start)}`,
    )
    setJustAdded(false)
    requestAnimationFrame(() => setJustAdded(true))
  }, [source.id])

  useEffect(() => {
    samplerActions.addToTimeline = addToTimeline
    samplerActions.togglePreview = togglePreview
    return () => {
      if (samplerActions.addToTimeline === addToTimeline) delete samplerActions.addToTimeline
      if (samplerActions.togglePreview === togglePreview) delete samplerActions.togglePreview
    }
  }, [addToTimeline, togglePreview])

  // --------------------------------------------------------------- zoom
  const zoomBy = (factor: number) => {
    const v = viewRef.current
    // Zoom around the selection when it's on screen, else the centre.
    const sel = selection
    const anchor =
      sel && sel.end > v.start && sel.start < v.start + v.dur ? (sel.start + sel.end) / 2 : v.start + v.dur / 2
    setView(zoomAround(v, factor, anchor, (anchor - v.start) / v.dur, total))
  }
  const isWhole = view.dur >= total - 1e-6
  const canZoomIn = view.dur > 0.051
  const precision = readoutPrecision(selection ? selection.end - selection.start : total)
  const playLabel = selection ? 'Play selection' : cue != null ? 'Play from cue' : 'Play from start'

  return (
    <>
      <header className="sh-panel-head sh-sampler__head">
        <span className="sh-sampler__title">Sampler</span>
        <span className="sh-sampler__slash" aria-hidden="true">/</span>
        <span className="sh-sampler__kind" aria-hidden="true">
          {source.kind === 'video' ? <Film /> : <Music />}
        </span>
        <h2 className="sh-sampler__name" title={source.name}>
          {source.name}
        </h2>
        <span className="sh-sampler__meta">
          <span className="mono">{formatTime(total)}</span>
          <span className="sh-dot" />
          {(source.sampleRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} kHz
          <span className="sh-dot" />
          {channelLabel(source.channels)}
        </span>
        <div className="sh-sampler__zoom" role="group" aria-label="Waveform zoom">
          <button type="button" className="icon-btn" onClick={() => zoomBy(1 / 1.8)} disabled={!canZoomIn} aria-label="Zoom in" data-tip={`Zoom in  ${MOD}+scroll`}>
            <ZoomIn />
          </button>
          <button type="button" className="icon-btn" onClick={() => zoomBy(1.8)} disabled={isWhole} aria-label="Zoom out" data-tip="Zoom out">
            <ZoomOut />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => selection && setView(fitRange(selection, total))}
            disabled={!selection}
            aria-label="Zoom to selection"
            data-tip="Zoom to selection"
          >
            <ScanSearch />
          </button>
          <button type="button" className="icon-btn" onClick={() => setView({ start: 0, dur: total })} disabled={isWhole} aria-label="Fit whole file" data-tip="Fit whole file">
            <Maximize2 />
          </button>
        </div>
      </header>

      <div className="sh-sampler__body">
        <WaveStage
          source={source}
          view={view}
          setView={setView}
          selection={selection}
          setSelection={setSelection}
          cue={cue}
          setCue={setCue}
          draggingRef={draggingRef}
          playheadRef={stagePlayhead}
          clipLabel={baseName(source.name)}
        />
        <Minimap source={source} view={view} setView={setView} selection={selection} cue={cue} playheadRef={miniPlayhead} />
      </div>

      <footer className="sh-sampler__foot">
        <div className="sh-sampler__transport">
          <button
            type="button"
            className="btn sh-play"
            data-active={previewing || undefined}
            onClick={togglePreview}
            aria-label={previewing ? 'Stop preview' : playLabel}
            data-tip={`${previewing ? 'Stop' : playLabel}  ${SHIFT}Space`}
            data-tip-pos="top"
          >
            {previewing ? <Square className="sh-play__stop" /> : <Play className="sh-play__icon" />}
            {previewing ? 'Stop' : 'Preview'}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-pressed={loop}
            onClick={() => setLoop(!loop)}
            aria-label="Loop preview"
            data-tip={loop ? 'Looping preview' : 'Loop preview'}
            data-tip-pos="top"
          >
            <Repeat />
          </button>
        </div>

        <div className="sh-readouts" aria-live="off">
          {selection ? (
            <>
              <Readout label="Start" value={formatTime(selection.start, { precision })} />
              <Readout label="End" value={formatTime(selection.end, { precision })} />
              <Readout label="Length" value={formatLength(selection.end - selection.start)} strong />
            </>
          ) : cue != null ? (
            <>
              <Readout label="Cue" value={formatTime(cue, { precision: 3 })} />
              <span className="sh-readouts__hint">Drag across the waveform to select a sample</span>
            </>
          ) : (
            <span className="sh-readouts__hint">Drag across the waveform to select a sample · click to set a cue</span>
          )}
        </div>

        <div className="sh-sampler__add">
          <div
            className="sh-drag-handle"
            draggable
            onDragStart={(e) =>
              beginSourceDrag(
                e,
                source.id,
                selection,
                baseName(source.name),
                formatTime(selection ? selection.end - selection.start : total),
              )
            }
            onDragEnd={endSourceDrag}
            aria-label={selection ? 'Drag selection onto the timeline' : 'Drag whole file onto the timeline'}
            data-tip={selection ? 'Drag selection to the timeline' : 'Drag whole file to the timeline'}
            data-tip-pos="top"
          >
            <GripVertical aria-hidden="true" />
          </div>
          <button
            type="button"
            className="btn btn--primary sh-add"
            data-flash={justAdded || undefined}
            onClick={addToTimeline}
            data-tip="Adds at the playhead on the selected track"
            data-tip-pos="top"
          >
            {justAdded ? <Check /> : <Plus />}
            <span className="sh-add__label">{justAdded ? 'Added' : selection ? 'Add to timeline' : 'Add whole file'}</span>
            <kbd className="kbd sh-kbd--on-accent">A</kbd>
          </button>
        </div>
      </footer>
    </>
  )
}

function Readout({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <span className="sh-readout" data-strong={strong || undefined}>
      <span className="sh-readout__label">{label}</span>
      <span className="sh-readout__value mono">{value}</span>
    </span>
  )
}
