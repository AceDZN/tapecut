import { memo, useEffect, useRef, useState } from 'react'
import { AudioLines, Film, Link2, LoaderCircle, Music, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { useEditor } from '../../store'
import { engine as engine } from '../../audio'
import type { ImportJob, Source } from '../../types'
import { formatBytes, formatTime } from '../../lib/time'
import { isLinkStage, stageParts } from '../../lib/linkImport'
import { prepareCanvas, useDevicePixelRatio } from './canvas'
import { beginSourceDrag, endSourceDrag } from './dnd'
import { openFilePicker } from './files'
import { cancelLinkJob } from './linkImport'
import { MOD, SHIFT } from './platform'
import { askConfirm, useShell } from './shellStore'
import { paintWaveform, WAVE_ACCENT, WAVE_COLOR_DIM } from './wave'

const THUMB_W = 220
const THUMB_H = 22

const FILE_STAGE_TEXT: Record<'reading' | 'decoding' | 'analyzing', string> = {
  reading: 'Reading file…',
  decoding: 'Decoding audio…',
  analyzing: 'Drawing waveform…',
}

function jobStageParts(job: ImportJob): { text: string; pct: number | null } {
  if (isLinkStage(job.stage)) return stageParts(job.stage, job.progress)
  return { text: FILE_STAGE_TEXT[job.stage], pct: job.progress == null ? null : Math.round(job.progress * 100) }
}

const openLinkImport = () => useShell.getState().openLinkImport()

export function addWholeSource(id: string) {
  const st = useEditor.getState()
  const clip = st.addClipFromSource(id, { start: engine.getTime() })
  if (!clip) return
  const track = useEditor.getState().tracks.find((t) => t.id === clip.trackId)
  st.toast(
    `Added ${formatTime(clip.duration)} to ${track?.name ?? 'the timeline'}`,
    'success',
    `“${clip.name}” at ${formatTime(clip.start)}`,
  )
}

async function removeSourceWithConfirm(id: string) {
  const st = useEditor.getState()
  const source = st.sources[id]
  if (!source) return
  const uses = Object.values(st.clips).filter((c) => c.sourceId === id).length
  if (uses > 0) {
    const ok = await askConfirm({
      title: `Remove “${source.name}”?`,
      body: `It’s used by ${uses} ${uses === 1 ? 'clip' : 'clips'} on the timeline. Removing the file deletes ${
        uses === 1 ? 'that clip' : 'those clips'
      } too, and this can’t be undone.`,
      confirmLabel: uses === 1 ? 'Remove file and clip' : 'Remove file and clips',
      danger: true,
    })
    if (!ok) return
  }
  useEditor.getState().removeSource(id)
}

function Thumb({ source, active }: { source: Source; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const dpr = useDevicePixelRatio()
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = prepareCanvas(canvas, THUMB_W, THUMB_H)
    if (!ctx) return
    paintWaveform(ctx, source, {
      offset: 0,
      duration: source.duration,
      x: 0,
      y: 2,
      width: THUMB_W,
      height: THUMB_H - 4,
      color: active ? WAVE_ACCENT : WAVE_COLOR_DIM,
    })
  }, [source, active, dpr])
  return <canvas ref={ref} className="sh-lib__thumb" aria-hidden="true" />
}

const SourceRow = memo(function SourceRow({ id }: { id: string }) {
  const source = useEditor((s) => s.sources[id])
  const active = useEditor((s) => s.activeSourceId === id)
  const uses = useEditor((s) => {
    let n = 0
    for (const c of Object.values(s.clips)) if (c.sourceId === id) n++
    return n
  })
  const setActive = useEditor((s) => s.setActiveSource)
  if (!source) return null
  const KindIcon = source.kind === 'video' ? Film : Music

  return (
    <li
      className="sh-lib__item"
      data-active={active || undefined}
      draggable
      onDragStart={(e) => beginSourceDrag(e, id, null, source.name, formatTime(source.duration))}
      onDragEnd={endSourceDrag}
    >
      <button
        type="button"
        className="sh-lib__main"
        onClick={() => setActive(id)}
        aria-current={active || undefined}
        title={source.name}
      >
        <span className="sh-lib__source-icon" aria-hidden="true"><KindIcon /></span>
        <span className="sh-lib__text">
          <span className="sh-lib__name">{source.name}</span>
          <span className="sh-lib__meta">
            <span>{source.name.split('.').pop()?.toUpperCase()} · {(source.sampleRate / 1000).toLocaleString()} kHz</span>
            <span className="sh-lib__kind" aria-label={source.kind === 'video' ? 'Video' : 'Audio'}>
              <KindIcon aria-hidden="true" />
            </span>
            <span>{formatBytes(source.size)}</span>
            {uses > 0 && (
              <span className="sh-lib__uses" aria-label={`Used by ${uses} clips`}>
                {uses} in use
              </span>
            )}
          </span>
        </span>
        <span className="sh-lib__duration mono">{formatTime(source.duration, { precision: 1 })}</span>
        <Thumb source={source} active={active} />
      </button>
      <div className="sh-lib__actions">
        <button
          type="button"
          className="icon-btn"
          aria-label={`Add ${source.name} to timeline`}
          data-tip="Add to timeline" data-tip-pos="left"
          onClick={() => addWholeSource(id)}
        >
          <Plus />
        </button>
        <button
          type="button"
          className="icon-btn sh-icon-btn--danger"
          aria-label={`Remove ${source.name}`}
          data-tip="Remove" data-tip-pos="left"
          onClick={() => void removeSourceWithConfirm(id)}
        >
          <Trash2 />
        </button>
      </div>
    </li>
  )
})

function JobRow({ job }: { job: ImportJob }) {
  const { text, pct } = jobStageParts(job)
  const link = isLinkStage(job.stage)
  return (
    <li className="sh-lib__item sh-lib__job" aria-busy="true" data-link={link || undefined}>
      <span className="sh-lib__job-icon">
        <LoaderCircle className="sh-spin" aria-hidden="true" />
      </span>
      <span className="sh-lib__text">
        <span className="sh-lib__name" title={job.name}>
          {job.name}
        </span>
        <span className="sh-lib__meta">
          <span>{text}</span>
          {pct != null && <span className="mono">{pct}%</span>}
        </span>
        <span
          className="sh-progress sh-progress--thin"
          data-indeterminate={pct == null || undefined}
          role="progressbar"
          aria-label={`Importing ${job.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? undefined}
        >
          <span className="sh-progress__fill" style={pct == null ? undefined : { transform: `scaleX(${pct / 100})` }} />
        </span>
      </span>
      {job.cancelable && (
        <button
          type="button"
          className="icon-btn sh-lib__job-cancel"
          aria-label={`Cancel importing ${job.name}`}
          data-tip="Cancel" data-tip-pos="left"
          onClick={() => cancelLinkJob(job.id)}
        >
          <X />
        </button>
      )}
    </li>
  )
}

export function Library() {
  const order = useEditor((s) => s.sourceOrder)
  const jobs = useEditor((s) => s.importJobs)
  const hydrated = useEditor((s) => s.hydrated)
  const [query, setQuery] = useState('')
  const sources = useEditor((s) => s.sources)
  const visibleOrder = order.filter((id) => sources[id]?.name.toLowerCase().includes(query.trim().toLowerCase()))
  const empty = order.length === 0 && jobs.length === 0

  return (
    <aside className="sh-lib" aria-label="Media library">
      <header className="sh-panel-head">
        <span className="label">Media</span>
        {order.length > 0 && <span className="sh-lib__count mono">{order.length}</span>}
        <button
          type="button"
          className="btn sh-lib__link"
          onClick={openLinkImport}
          aria-label="Import from link"
          data-tip={`Import from link  ${SHIFT}${MOD}L`}
        >
          <Link2 />
          Link
        </button>
        <button
          type="button"
          className="btn btn--primary sh-lib__import"
          onClick={openFilePicker}
          data-tip={`Import audio or video  ${MOD}O`}
        >
          <Upload />
          Import
        </button>
      </header>

      <label className="sh-lib__search">
        <Search aria-hidden="true" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search media…" aria-label="Search media" />
      </label>
      <div className="sh-lib__scroll">
        {empty && hydrated ? (
          <div className="sh-lib__empty">
            <AudioLines aria-hidden="true" />
            <p>Imported files show up here.</p>
            <p className="sh-lib__empty-sub">Drag one onto the timeline, or open it in the sampler to cut a piece out.</p>
          </div>
        ) : empty && !hydrated ? (
          <ul className="sh-lib__list" aria-hidden="true">
            <li className="sh-lib__skeleton" />
            <li className="sh-lib__skeleton" />
          </ul>
        ) : (
          <ul className="sh-lib__list">
            {visibleOrder.map((id) => (
              <SourceRow key={id} id={id} />
            ))}
            {visibleOrder.length === 0 && query && <li className="sh-lib__no-results">No files match “{query}”.</li>}
            {jobs.map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </ul>
        )}

        <button type="button" className="sh-lib__drop" onClick={openFilePicker}>
          <Upload aria-hidden="true" />
          <span>
            Drop files or <span className="sh-lib__drop-link">browse</span>
          </span>
          <span className="sh-lib__drop-sub">Paste files or a link with {MOD}V</span>
        </button>
      </div>
    </aside>
  )
}
