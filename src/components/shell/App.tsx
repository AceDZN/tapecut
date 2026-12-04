import { useEffect, useRef } from 'react'
import { engine } from '../../audio'
import { initPersistence } from '../../persist'
import { useEditor } from '../../store'
import { Timeline } from '../timeline/Timeline'
import { ConfirmDialog } from './ConfirmDialog'
import { ExportDialog } from './ExportDialog'
import { FileDropOverlay, useGlobalFileDrop, usePasteImport } from './fileDrop'
import { Library } from './Library'
import { LinkImportDialog } from './LinkImportDialog'
import { fetchLinkStatus } from './linkImport'
import { Sampler } from './sampler/Sampler'
import { ShortcutSheet } from './ShortcutSheet'
import { Splitter, useSplitRatio } from './Splitter'
import { Toasts } from './Toasts'
import { TopBar } from './TopBar'
import { useShellShortcuts } from './shortcuts'
import './shell.css'

let persistenceStarted = false

function usePersistence() {
  useEffect(() => {
    if (persistenceStarted) return
    persistenceStarted = true
    initPersistence().catch((err: unknown) => {
      console.error('Tapecut: restoring the last project failed', err)
      const st = useEditor.getState()
      st.toast('Couldn’t restore your last session', 'error', 'Starting with an empty project.')
      if (!st.hydrated) st.setHydrated()
    })
  }, [])
}

/**
 * A button clicked with the mouse shouldn't keep focus: Space (timeline play)
 * would otherwise "click" it again, e.g. adding the same clip twice.
 * Keyboard activation (detail === 0) keeps focus for keyboard users.
 */
function useBlurAfterMouseClick() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.detail === 0 || !(e.target instanceof Element)) return
      const button = e.target.closest('button')
      if (button && button.closest('.sh-topbar, .sh-lib, .sh-sampler') && document.activeElement === button) {
        button.blur()
      }
    }
    window.addEventListener('click', onClick)
    return () => window.removeEventListener('click', onClick)
  }, [])
}

export function App() {
  const appRef = useRef<HTMLDivElement>(null)
  const [ratio, setRatio, resetRatio] = useSplitRatio()
  const dragging = useGlobalFileDrop()

  usePersistence()
  useBlurAfterMouseClick()
  usePasteImport()
  useShellShortcuts()

  // So Import from link opens straight into the right state (set up, signed in).
  useEffect(() => {
    void fetchLinkStatus()
  }, [])

  // A route change or a smaller viewport removes the workbench. Keep its
  // position, but stop sound when there are no longer visible transport controls.
  useEffect(() => () => {
    engine.pause()
    engine.stopPreview()
  }, [])

  return (
    <div className="sh-app" ref={appRef} style={{ '--split': ratio } as React.CSSProperties}>
      <TopBar />
      <div className="sh-upper">
        <Library />
        <Sampler />
      </div>
      <Splitter containerRef={appRef} ratio={ratio} onChange={setRatio} onReset={resetRatio} />
      <main className="sh-lower">
        <Timeline />
      </main>

      <ExportDialog />
      <LinkImportDialog />
      <ShortcutSheet />
      <ConfirmDialog />
      <Toasts />
      <FileDropOverlay visible={dragging} />
    </div>
  )
}
