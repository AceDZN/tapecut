import { CircleHelp, Download, FilePlus, Redo2, Undo2 } from 'lucide-react'
import { engine } from '../../audio'
import { getProjectDuration, useEditor } from '../../store'
import { formatTime } from '../../lib/time'
import { AccountButton } from '../auth/AccountButton'
import { Logo } from './Logo'
import { askConfirm, useShell } from './shellStore'
import { MOD, SHIFT } from './platform'

export async function newProject() {
  const s = useEditor.getState()
  const hasWork = s.sourceOrder.length > 0 || Object.keys(s.clips).length > 0
  if (hasWork) {
    const ok = await askConfirm({
      title: 'Start a new project?',
      body: 'This clears the timeline and removes every imported file from this browser. It can’t be undone.',
      confirmLabel: 'Start new project',
      danger: true,
    })
    if (!ok) return
  }
  engine.stopPreview()
  if (useEditor.getState().isPlaying) engine.stop()
  useEditor.getState().resetProject()
}

export function openExport() {
  if (getProjectDuration() <= 0) {
    useEditor.getState().toast('Nothing to export yet', 'info', 'Add a clip to the timeline first.')
    return
  }
  useShell.getState().setExportOpen(true)
}

function ProjectMeta() {
  const clipCount = useEditor((s) => Object.keys(s.clips).length)
  const duration = useEditor((s) => getProjectDuration(s))
  if (!clipCount) return null
  return (
    <div className="sh-topbar__meta" aria-label="Project summary">
      <span>
        {clipCount} {clipCount === 1 ? 'clip' : 'clips'}
      </span>
      <span className="sh-topbar__meta-dot" />
      <span className="mono">{formatTime(duration, { precision: 1 })}</span>
    </div>
  )
}

export function TopBar() {
  const canUndo = useEditor((s) => s.past.length > 0)
  const canRedo = useEditor((s) => s.future.length > 0)
  const canExport = useEditor((s) => getProjectDuration(s) > 0)
  const undo = useEditor((s) => s.undo)
  const redo = useEditor((s) => s.redo)
  const setShortcutsOpen = useShell((s) => s.setShortcutsOpen)

  const exportButton = (
    <button
      id="sh-export-btn"
      type="button"
      className="btn btn--primary sh-topbar__export"
      onClick={openExport}
      disabled={!canExport}
      data-tip={canExport ? `Export  ${MOD}E` : undefined}
    >
      <Download />
      Export
    </button>
  )

  return (
    <header className="sh-topbar">
      <div className="sh-topbar__left">
        <Logo href="/" />
        <span className="sh-topbar__sep" aria-hidden="true" />
        <div className="sh-topbar__group">
          <button type="button" className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo" data-tip={`Undo  ${MOD}Z`}>
            <Undo2 />
          </button>
          <button type="button" className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo" data-tip={`Redo  ${SHIFT}${MOD}Z`}>
            <Redo2 />
          </button>
        </div>
        <button type="button" className="btn btn--ghost sh-topbar__new" onClick={() => void newProject()}>
          <FilePlus />
          New project
        </button>
      </div>

      <ProjectMeta />

      <div className="sh-topbar__right">
        <button
          type="button"
          className="icon-btn"
          onClick={() => setShortcutsOpen(true)}
          aria-label="Keyboard shortcuts"
          data-tip="Shortcuts  ?"
        >
          <CircleHelp />
        </button>
        <AccountButton />
        {canExport ? (
          exportButton
        ) : (
          // Disabled buttons swallow hover, so the explanation lives on a wrapper.
          <span className="sh-tip-wrap" data-tip="Add a clip to the timeline to export">
            {exportButton}
          </span>
        )}
      </div>
    </header>
  )
}
