import { useEffect } from 'react'
import { openFilePicker } from './files'
import { isModalOpen, isTypingTarget } from './platform'
import { samplerActions, useShell } from './shellStore'
import { openExport } from './TopBar'

/**
 * Shortcuts owned by the shell. Everything else (Space, S, Delete, undo/redo,
 * arrows, zoom, L, N, M…) belongs to the timeline.
 */
export function useShellShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      if (isModalOpen() || isTypingTarget(e.target)) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      let handled = true

      if (mod && !e.shiftKey && !e.altKey && key === 'e') openExport()
      else if (mod && !e.shiftKey && !e.altKey && key === 'o') openFilePicker()
      else if (mod && e.shiftKey && !e.altKey && key === 'l') useShell.getState().openLinkImport()
      else if (!mod && !e.altKey && e.shiftKey && e.code === 'Space' && samplerActions.togglePreview) {
        if (e.repeat) return e.preventDefault()
        samplerActions.togglePreview()
      } else if (!mod && !e.altKey && !e.shiftKey && key === 'a' && samplerActions.addToTimeline) {
        if (e.repeat) return
        samplerActions.addToTimeline()
      } else if (!mod && !e.altKey && e.key === '?') useShell.getState().setShortcutsOpen(true)
      else handled = false

      if (handled) {
        e.preventDefault()
        // Capture phase + stop: Shift+Space must not also reach the timeline's Space handler.
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
