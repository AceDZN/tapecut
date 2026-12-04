import { useEffect } from 'react'
import { getProjectDuration, useEditor } from '../../store'
import { engine } from '../../audio'
import { view, zoomBy, zoomToFit } from './view'
import {
  deleteSelected,
  duplicateSelected,
  nudgeSelected,
  seekTo,
  selectAllClips,
  splitAtPlayhead,
  toggleLoop,
  togglePlay,
  toggleSnap,
  toggleTrackMute,
} from './actions'

const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color'])

/** Typing into a field: never steal keys. Sliders/checkboxes only keep the keys they use. */
function fieldOwnsKey(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type
    if (!NON_TEXT_INPUTS.has(type)) return true
    if (type === 'range') return /^(Arrow|Page|Home$|End$)/.test(key)
  }
  return false
}

/** Keyboard-focused buttons keep Space/Enter for activation (accessibility). */
function keyboardFocusedControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (!/^(BUTTON|A|SUMMARY)$/.test(target.tagName) && target.getAttribute('role') !== 'button') return false
  try {
    return target.matches(':focus-visible')
  } catch {
    return false
  }
}

function blurPointerFocusedButton() {
  const a = document.activeElement
  if (a instanceof HTMLElement && a !== document.body && /^(BUTTON|INPUT)$/.test(a.tagName)) a.blur()
}

export function useTimelineShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      if (fieldOwnsKey(e.target, e.key)) return
      const mod = e.metaKey || e.ctrlKey
      const s = useEditor.getState()
      const handled = () => e.preventDefault()

      // ------------------------------------------------ modifier combos we own
      if (mod) {
        if (e.altKey) return
        const k = e.key.toLowerCase()
        if (k === 'z') {
          handled()
          if (e.shiftKey) s.redo()
          else s.undo()
        } else if (k === 'y' && e.ctrlKey && !e.metaKey) {
          handled()
          s.redo()
        } else if (k === 'a' && !e.shiftKey) {
          handled()
          selectAllClips()
        } else if (k === 'd' && !e.shiftKey) {
          handled()
          duplicateSelected()
        }
        return
      }
      if (e.altKey) return

      switch (e.key) {
        case ' ':
          if (e.shiftKey) return // shell: sampler preview
          if (keyboardFocusedControl(e.target)) return
          handled()
          blurPointerFocusedButton()
          if (!e.repeat) togglePlay()
          return
        case 'Enter':
        case 'Home':
          if (e.shiftKey) return
          if (e.key === 'Enter' && keyboardFocusedControl(e.target)) return
          handled()
          blurPointerFocusedButton()
          seekTo(0)
          return
        case 'End':
          if (e.shiftKey) return
          handled()
          seekTo(getProjectDuration())
          return
        case 'Delete':
        case 'Backspace':
          if (!s.selectedClipIds.length) return
          handled()
          deleteSelected()
          return
        case 'Escape':
          if (view.cancelGesture) {
            handled()
            view.cancelGesture()
            return
          }
          if (s.selectedClipIds.length) {
            handled()
            s.clearSelection()
          }
          return
        case 'ArrowLeft':
        case 'ArrowRight': {
          handled()
          const dir = e.key === 'ArrowLeft' ? -1 : 1
          if (s.selectedClipIds.length) nudgeSelected(dir * (e.shiftKey ? 100 : 10))
          else seekTo(engine.getTime() + dir * (e.shiftKey ? 5 : 1))
          return
        }
        case '=':
        case '+':
          handled()
          zoomBy(1.5)
          return
        case '-':
        case '_':
          handled()
          zoomBy(1 / 1.5)
          return
      }

      const k = e.key.toLowerCase()
      if (e.shiftKey) {
        if (k === 'z') {
          handled()
          zoomToFit()
        }
        return
      }
      if (e.repeat && k !== 's') return
      switch (k) {
        case 's':
          if (e.repeat) return
          handled()
          splitAtPlayhead()
          return
        case 'l':
          handled()
          toggleLoop()
          return
        case 'n':
          handled()
          toggleSnap()
          return
        case 'm':
          if (!s.selectedTrackId) return
          handled()
          toggleTrackMute(s.selectedTrackId)
          return
      }
    }

    // A pointer-focused button would otherwise "click" on Space keyup.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' && !e.shiftKey && !fieldOwnsKey(e.target, e.key) && !keyboardFocusedControl(e.target)) {
        if (e.target instanceof HTMLButtonElement) e.preventDefault()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])
}
