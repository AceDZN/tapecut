import { useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Download } from 'lucide-react'
import { downloadBlob, exportProject } from '../../audio'
import { getProjectDuration, useEditor } from '../../store'
import type { ExportFormat, ExportOptions } from '../../types'
import { formatBytes, formatTime } from '../../lib/time'
import { Modal } from './Modal'
import { useShell } from './shellStore'
import { MOD, readLocal, writeLocal } from './platform'

type Bitrate = ExportOptions['bitrate']
const BITRATES: Bitrate[] = [128, 192, 256, 320]
const PREFS_KEY = 'tapecut.export.prefs'
const DEFAULT_NAME = 'tapecut-mix'

interface Prefs {
  format: ExportFormat
  bitrate: Bitrate
  normalize: boolean
}
const DEFAULT_PREFS: Prefs = { format: 'mp3', bitrate: 192, normalize: false }

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; progress: number }
  | { kind: 'done'; filename: string; size: number }
  | { kind: 'error'; message: string }

/** Strip characters filesystems reject, and any extension the user typed. */
function sanitizeName(raw: string): string {
  const cleaned = raw
    .replace(/\.(wav|mp3)$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
  return cleaned || DEFAULT_NAME
}

/** Rough size: WAV is 16-bit stereo at 44.1 kHz; MP3 is constant bitrate. */
function estimateBytes(format: ExportFormat, bitrate: Bitrate, seconds: number) {
  if (format === 'wav') return 44 + seconds * 44100 * 2 * 2
  return (seconds * bitrate * 1000) / 8
}

function loadPrefs(): Prefs {
  const p = readLocal<Partial<Prefs>>(PREFS_KEY, {})
  return {
    format: p.format === 'wav' || p.format === 'mp3' ? p.format : DEFAULT_PREFS.format,
    bitrate: BITRATES.includes(p.bitrate as Bitrate) ? (p.bitrate as Bitrate) : DEFAULT_PREFS.bitrate,
    normalize: typeof p.normalize === 'boolean' ? p.normalize : DEFAULT_PREFS.normalize,
  }
}

export function ExportDialog() {
  const open = useShell((s) => s.exportOpen)
  const setOpen = useShell((s) => s.setExportOpen)
  const projectDur = useEditor((s) => getProjectDuration(s))
  const loop = useEditor((s) => s.loop)

  const [prefs, setPrefs] = useState<Prefs>(loadPrefs)
  const [useLoop, setUseLoop] = useState(false)
  const [name, setName] = useState(DEFAULT_NAME)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const abortRef = useRef<AbortController | null>(null)

  // Fresh state each time the dialog opens (prefs persist, outcome doesn't).
  useEffect(() => {
    if (!open) return
    setPhase({ kind: 'idle' })
  }, [open])

  useEffect(() => {
    if (!loop) setUseLoop(false)
  }, [loop])

  useEffect(() => () => abortRef.current?.abort(), [])

  // The focused control can disappear when the phase changes; keep focus inside the dialog.
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => {
      const panel = document.querySelector('.sh-export')
      if (panel && !panel.contains(document.activeElement)) {
        panel.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(id)
  }, [open, phase.kind])

  const updatePrefs = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch }
      writeLocal(PREFS_KEY, next)
      return next
    })

  const loopDur = loop ? loop.end - loop.start : 0
  const range = useLoop && loop ? loop : null
  const seconds = range ? loopDur : projectDur
  const ext = prefs.format
  const filename = `${sanitizeName(name)}.${ext}`
  const running = phase.kind === 'running'
  const canExport = seconds > 0 && !running

  const start = () => {
    if (!canExport) return
    const controller = new AbortController()
    abortRef.current = controller
    setPhase({ kind: 'running', progress: 0 })
    const options: ExportOptions = {
      format: prefs.format,
      bitrate: prefs.bitrate,
      range: range ? { start: range.start, end: range.end } : null,
      normalize: prefs.normalize,
    }
    exportProject(
      options,
      (p) => {
        if (!controller.signal.aborted) setPhase({ kind: 'running', progress: Math.max(0, Math.min(1, p)) })
      },
      controller.signal,
    )
      .then((blob) => {
        if (controller.signal.aborted) return
        downloadBlob(blob, filename)
        setPhase({ kind: 'done', filename, size: blob.size })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          setPhase({ kind: 'idle' })
          return
        }
        const message = err instanceof Error && err.message ? err.message : 'Export failed. Please try again.'
        setPhase({ kind: 'error', message })
      })
      .finally(() => {
        if (abortRef.current === controller) abortRef.current = null
      })
  }

  const cancel = () => abortRef.current?.abort()
  const close = () => {
    if (running) return
    setOpen(false)
  }

  const pct = phase.kind === 'running' ? Math.round(phase.progress * 100) : 0

  let footer
  if (phase.kind === 'running') {
    footer = (
      <div className="sh-export__running">
        <div className="sh-export__progress-row">
          <span className="sh-export__progress-label">Rendering {filename}…</span>
          <span className="mono sh-export__pct">{pct}%</span>
        </div>
        <div className="sh-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="sh-progress__fill" style={{ transform: `scaleX(${phase.progress})` }} />
        </div>
        <div className="sh-export__actions">
          <button type="button" className="btn" onClick={cancel} data-autofocus>
            Cancel
          </button>
        </div>
      </div>
    )
  } else if (phase.kind === 'done') {
    footer = (
      <>
        <button type="button" className="btn btn--ghost" onClick={() => setPhase({ kind: 'idle' })}>
          Export again
        </button>
        <button type="button" className="btn btn--primary" onClick={close} data-autofocus>
          Done
        </button>
      </>
    )
  } else {
    footer = (
      <>
        <span className="sh-export__estimate">
          {seconds > 0 ? (
            <>
              <span className="mono">{formatTime(seconds, { precision: 1 })}</span>
              <span className="sh-export__dot">·</span>≈ {formatBytes(estimateBytes(prefs.format, prefs.bitrate, seconds))}
            </>
          ) : (
            'Nothing to export yet'
          )}
        </span>
        <button type="button" className="btn btn--ghost" onClick={close}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={start} disabled={!canExport}>
          <Download />
          {phase.kind === 'error' ? 'Try again' : 'Export'}
          <kbd className="kbd sh-kbd--on-accent">{MOD === '⌘' ? '⌘↵' : 'Ctrl ↵'}</kbd>
        </button>
      </>
    )
  }

  return (
    <Modal
      open={open}
      onClose={close}
      dismissible={!running}
      title="Export mix"
      subtitle="Render every audible track into a single file."
      width={500}
      returnFocus={() => document.getElementById('sh-export-btn')}
      footer={footer}
      className="sh-export"
    >
      {phase.kind === 'done' ? (
        <div className="sh-export__done">
          <div className="sh-export__done-icon">
            <CircleCheck />
          </div>
          <div>
            <div className="sh-export__done-title">
              Saved <span className="sh-export__done-name">{phase.filename}</span>
            </div>
            <div className="sh-export__done-meta">
              {formatBytes(phase.size)} · check your downloads folder
            </div>
          </div>
        </div>
      ) : (
        <form
          className="sh-export__form"
          data-disabled={running || undefined}
          onSubmit={(e) => {
            e.preventDefault()
            start()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              start()
            }
          }}
        >
          <fieldset className="sh-field" disabled={running}>
            <legend className="sh-field__label">Format</legend>
            <div className="sh-seg" role="radiogroup" aria-label="Format">
              {(
                [
                  ['wav', 'WAV', 'Lossless, large'],
                  ['mp3', 'MP3', 'Small, shareable'],
                ] as const
              ).map(([value, title, desc]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={prefs.format === value}
                  className="sh-seg__opt"
                  onClick={() => updatePrefs({ format: value })}
                  data-autofocus={prefs.format === value ? true : undefined}
                >
                  <span className="sh-seg__title">{title}</span>
                  <span className="sh-seg__desc">{desc}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="sh-field sh-field--collapsible" data-hidden={prefs.format !== 'mp3' || undefined} disabled={running || prefs.format !== 'mp3'}>
            <legend className="sh-field__label">Quality</legend>
            <div className="sh-chips" role="radiogroup" aria-label="MP3 bitrate">
              {BITRATES.map((b) => (
                <button
                  key={b}
                  type="button"
                  role="radio"
                  aria-checked={prefs.bitrate === b}
                  className="sh-chip"
                  onClick={() => updatePrefs({ bitrate: b })}
                >
                  <span className="mono">{b}</span> kbps
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="sh-field" disabled={running}>
            <legend className="sh-field__label">Range</legend>
            <div className="sh-radios" role="radiogroup" aria-label="Range">
              <button
                type="button"
                role="radio"
                aria-checked={!useLoop}
                className="sh-radio"
                onClick={() => setUseLoop(false)}
              >
                <span className="sh-radio__dot" />
                <span className="sh-radio__label">Whole project</span>
                <span className="mono sh-radio__meta">{formatTime(projectDur, { precision: 1 })}</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={useLoop}
                className="sh-radio"
                onClick={() => setUseLoop(true)}
                disabled={!loop}
                title={loop ? undefined : 'Shift-drag the timeline ruler to set a loop region'}
              >
                <span className="sh-radio__dot" />
                <span className="sh-radio__label">Loop region</span>
                <span className="mono sh-radio__meta">
                  {loop ? `${formatTime(loop.start, { precision: 1 })} – ${formatTime(loop.end, { precision: 1 })}` : 'No loop set'}
                </span>
              </button>
            </div>
          </fieldset>

          <fieldset className="sh-field" disabled={running}>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.normalize}
              className="sh-switch-row"
              onClick={() => updatePrefs({ normalize: !prefs.normalize })}
            >
              <span className="sh-switch-row__text">
                <span className="sh-switch-row__title">Normalize volume</span>
                <span className="sh-switch-row__desc">Raise or lower the whole mix so its loudest peak sits at −1 dB.</span>
              </span>
              <span className="sh-switch" aria-hidden="true">
                <span className="sh-switch__knob" />
              </span>
            </button>
          </fieldset>

          <fieldset className="sh-field" disabled={running}>
            <label className="sh-field__label" htmlFor="sh-export-name">
              File name
            </label>
            <div className="sh-input-suffix">
              <input
                id="sh-export-name"
                className="sh-input"
                value={name}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setName(sanitizeName(name))}
              />
              <span className="sh-input-suffix__ext mono">.{ext}</span>
            </div>
          </fieldset>

          {phase.kind === 'error' && (
            <div className="sh-alert" role="alert">
              <CircleAlert />
              <span>{phase.message}</span>
            </div>
          )}
        </form>
      )}
    </Modal>
  )
}
