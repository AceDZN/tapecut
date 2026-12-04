import { getProjectDuration, useEditor } from '../../store'
import type { Clip } from '../../types'
import { engine } from '../../audio'
import { view } from './view'

/** Shared by toolbar buttons and keyboard shortcuts. */

export function seekTo(t: number) {
  view.followSuspended = false
  engine.seek(Math.max(0, t))
}

export function togglePlay() {
  view.followSuspended = false
  engine.toggle()
}

/** Stop while playing returns to where playback started; stop while stopped returns to 0. */
export function stopOrRewind() {
  if (useEditor.getState().isPlaying) engine.stop()
  else seekTo(0)
}

export function splitAtPlayhead() {
  useEditor.getState().splitAt(engine.getTime())
}

export function deleteSelected() {
  const s = useEditor.getState()
  s.removeClips(s.selectedClipIds)
}

export function duplicateSelected() {
  const s = useEditor.getState()
  s.duplicateClips(s.selectedClipIds)
}

export function selectAllClips() {
  const s = useEditor.getState()
  s.selectClips(Object.keys(s.clips))
}

export function toggleSnap() {
  const s = useEditor.getState()
  s.setSnapEnabled(!s.snapEnabled)
}

/** No loop yet: create one around the selection (else the whole project) and enable it. */
export function toggleLoop() {
  const s = useEditor.getState()
  if (s.loop) {
    s.setLoopEnabled(!s.loopEnabled)
    return
  }
  const selected = s.selectedClipIds.map((id) => s.clips[id]).filter(Boolean) as Clip[]
  let start = 0
  let end = getProjectDuration(s)
  if (selected.length) {
    start = Math.min(...selected.map((c) => c.start))
    end = Math.max(...selected.map((c) => c.start + c.duration))
  }
  if (end - start < 0.05) end = start + 8
  s.setLoop({ start, end })
  useEditor.getState().setLoopEnabled(true)
}

/** Move selected clips by `px` screen pixels worth of time (one undo step per press). */
export function nudgeSelected(px: number) {
  const s = useEditor.getState()
  const clips = s.selectedClipIds.map((id) => s.clips[id]).filter(Boolean) as Clip[]
  if (!clips.length) return
  let dt = px / s.pxPerSec
  const minStart = Math.min(...clips.map((c) => c.start))
  dt = Math.max(dt, -minStart)
  if (Math.abs(dt) < 1e-9) return
  s.pushHistory()
  useEditor.setState((st) => {
    const next = { ...st.clips }
    for (const c of clips) next[c.id] = { ...next[c.id], start: next[c.id].start + dt }
    return { clips: next }
  })
}

export function toggleTrackMute(trackId: string) {
  const s = useEditor.getState()
  const t = s.tracks.find((x) => x.id === trackId)
  if (!t) return
  s.pushHistory()
  s.updateTrack(trackId, { muted: !t.muted })
}

export function toggleTrackSolo(trackId: string) {
  const s = useEditor.getState()
  const t = s.tracks.find((x) => x.id === trackId)
  if (!t) return
  s.pushHistory()
  s.updateTrack(trackId, { solo: !t.solo })
}

/** Double-click a clip: show its source range in the sampler. */
export function revealInSampler(clipId: string) {
  const s = useEditor.getState()
  const c = s.clips[clipId]
  if (!c) return
  s.setActiveSource(c.sourceId)
  useEditor.getState().setSourceSelection({ start: c.offset, end: c.offset + c.duration })
}
