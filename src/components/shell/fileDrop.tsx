import { useEffect, useState } from 'react'
import { Upload } from 'lucide-react'
import { linkFromPastedText } from '../../lib/linkImport'
import { importAndReveal } from './files'
import { isModalOpen, isTypingTarget } from './platform'
import { useShell } from './shellStore'

const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')

/**
 * Window-wide OS file drop. Returns whether files are being dragged over the
 * window. Internal drags (sources → timeline) carry no 'Files' type and are ignored.
 */
export function useGlobalFileDrop() {
  const [active, setActive] = useState(false)

  useEffect(() => {
    // dragenter/leave fire for every child element crossed; a depth counter avoids flicker.
    let depth = 0
    const reset = () => {
      depth = 0
      setActive(false)
    }
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setActive(true)
    }
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      // relatedTarget null means the pointer left the window.
      if (depth === 0 || e.relatedTarget === null) reset()
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      // Always swallow file drops so the browser never navigates to the file.
      e.preventDefault()
      reset()
      const files = e.dataTransfer?.files
      if (files?.length) void importAndReveal(files)
    }
    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('blur', reset)
    }
  }, [])

  return active
}

/**
 * Cmd/Ctrl+V with files on the clipboard imports them; with a single supported
 * link it opens Import from link, pre-filled.
 */
export function usePasteImport() {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isTypingTarget(e.target)) return
      const files = Array.from(e.clipboardData?.files ?? [])
      if (files.length) {
        e.preventDefault()
        void importAndReveal(files)
        return
      }
      if (isModalOpen()) return
      const link = linkFromPastedText(e.clipboardData?.getData('text/plain') ?? '')
      if (!link) return
      e.preventDefault()
      useShell.getState().openLinkImport(link)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])
}

export function FileDropOverlay({ visible }: { visible: boolean }) {
  return (
    <div className="sh-dropover" data-visible={visible || undefined} aria-hidden={!visible}>
      <div className="sh-dropover__card">
        <span className="sh-dropover__icon">
          <Upload />
        </span>
        <span className="sh-dropover__title">Drop to import</span>
        <span className="sh-dropover__sub">Audio or video · as many files as you like</span>
      </div>
    </div>
  )
}
