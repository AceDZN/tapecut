import type { DragEvent } from 'react'
import type { TimeRange } from '../../types'

export const SOURCE_MIME = 'application/x-tapecut-source'

/** Start an HTML5 drag carrying a source (or a range of it) toward the timeline. */
export function beginSourceDrag(
  e: DragEvent,
  sourceId: string,
  range: TimeRange | null,
  label: string,
  meta: string,
) {
  const payload = { sourceId, range: range ? { start: range.start, end: range.end } : null }
  e.dataTransfer.setData(SOURCE_MIME, JSON.stringify(payload))
  e.dataTransfer.effectAllowed = 'copy'
  window.__tapecutDrag = payload

  const ghost = document.createElement('div')
  ghost.className = 'sh-drag-ghost'
  const name = document.createElement('span')
  name.className = 'sh-drag-ghost__name'
  name.textContent = label
  const dur = document.createElement('span')
  dur.className = 'sh-drag-ghost__meta'
  dur.textContent = meta
  ghost.append(name, dur)
  document.body.appendChild(ghost)
  e.dataTransfer.setDragImage(ghost, 14, 15)
  // The browser snapshots the ghost synchronously; it can go right after.
  setTimeout(() => ghost.remove(), 0)
}

export function endSourceDrag() {
  window.__tapecutDrag = undefined
}
