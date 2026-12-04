import { decodeToSource } from '../../audio/import'
import { uid, useEditor } from '../../store'
import type { Clip, Source, Track } from '../../types'
import { zoomToFit } from '../timeline/view'

// Matching excerpts of the original stems; every clip keeps its source time
// aligned with the timeline, even when a part drops out of the arrangement.
const STEMS = [
  {
    file: '0 Lead Vocals.mp3', name: 'Lead vocals', color: '#ff6b9a', volume: 1,
    clips: [
      { start: 8, end: 24, name: 'Verse', fadeIn: 0.08, fadeOut: 0.3 },
      { start: 32, end: 48, name: 'Hook', fadeIn: 0.08, fadeOut: 0.4 },
      { start: 52, end: 60, name: 'Last phrase', fadeIn: 0.08, fadeOut: 1.2 },
    ],
  },
  {
    file: '1 Drums.mp3', name: 'Drums', color: '#9be36b', volume: 0.85,
    clips: [
      { start: 4, end: 24, name: 'Groove', fadeIn: 0.04, fadeOut: 0 },
      { start: 24, end: 32, name: 'Build', fadeIn: 0, fadeOut: 0.25 },
      { start: 40, end: 60, name: 'Drums return', fadeIn: 0.04, fadeOut: 1.2 },
    ],
  },
  {
    file: '2 Bass.mp3', name: 'Bass', color: '#8b7cff', volume: 0.8,
    clips: [
      { start: 4, end: 32, name: 'Bassline', fadeIn: 0.12, fadeOut: 0.4 },
      { start: 40, end: 60, name: 'Bass return', fadeIn: 0.12, fadeOut: 1.2 },
    ],
  },
  {
    file: '3 Guitar.mp3', name: 'Guitar', color: '#5cb8ff', volume: 0.9,
    clips: [
      { start: 0, end: 16, name: 'Guitar intro', fadeIn: 1.2, fadeOut: 0 },
      { start: 16, end: 32, name: 'Rhythm', fadeIn: 0, fadeOut: 0.3 },
      { start: 32, end: 40, name: 'Breakdown', fadeIn: 0.3, fadeOut: 0.4 },
      { start: 40, end: 56, name: 'Guitar return', fadeIn: 0.15, fadeOut: 1.5 },
    ],
  },
  {
    file: '4 Keyboard.mp3', name: 'Keys', color: '#3dd6c6', volume: 0.85,
    clips: [
      { start: 0, end: 24, name: 'Keys bed', fadeIn: 1.8, fadeOut: 1.2 },
      { start: 28, end: 40, name: 'Breakdown keys', fadeIn: 1.2, fadeOut: 0 },
      { start: 40, end: 64, name: 'Outro', fadeIn: 0, fadeOut: 4 },
    ],
  },
] as const

let loading: Promise<void> | null = null

/** Fetch once per click sequence, and keep demo files in normal autosave. */
export function loadDemoProject(): Promise<void> {
  if (loading) return loading
  loading = load().finally(() => { loading = null })
  return loading
}

async function load(): Promise<void> {
  const initial = useEditor.getState()
  if (initial.sourceOrder.length || Object.keys(initial.clips).length || initial.importJobs.length) return
  const jobs = STEMS.map(() => uid())
  // Loading yields to network/decoding. An import, reset or track edit wins
  // over the demo, including edits made before the first stem has decoded.
  const untouched = () => {
    const state = useEditor.getState()
    return state.sourceOrder.length === 0 && state.clips === initial.clips && state.tracks === initial.tracks &&
      state.importJobs.every((job) => jobs.includes(job.id))
  }

  const sources: Source[] = []
  try {
    for (const [index, stem] of STEMS.entries()) {
      if (!untouched()) return
      const jobId = jobs[index]
      const name = `${stem.name}.mp3`
      initial.upsertImportJob({ id: jobId, name, stage: 'reading', progress: null })
      const response = await fetch(`/demo/trust-the-process/${encodeURIComponent(stem.file)}`)
      if (!response.ok) throw new Error(`Couldn't load ${name}`)
      const file = await response.blob()
      sources.push(await decodeToSource(
        file,
        { id: uid(), name, kind: 'audio', size: file.size, addedAt: Date.now() },
        jobId,
      ))
      initial.removeImportJob(jobId)
    }
    if (!untouched()) return

    const tracks: Track[] = STEMS.map((stem) => ({
      id: uid(), name: stem.name, color: stem.color, volume: stem.volume, muted: false, solo: false,
    }))
    const clips: Record<string, Clip> = {}
    for (const [index, stem] of STEMS.entries()) {
      for (const part of stem.clips) {
        const id = uid()
        clips[id] = {
          id, sourceId: sources[index].id, trackId: tracks[index].id, name: part.name,
          start: part.start, offset: part.start, duration: part.end - part.start,
          gain: 1, fadeIn: part.fadeIn, fadeOut: part.fadeOut,
        }
      }
    }
    const selected = Object.values(clips).find((clip) => clip.name === 'Verse')!
    initial.pushHistory()
    // Commit the complete project at once: a failed fetch never leaves a
    // partial demo in the library or in autosave.
    useEditor.setState({
      sources: Object.fromEntries(sources.map((source) => [source.id, source])),
      sourceOrder: sources.map((source) => source.id),
      tracks, clips,
      activeSourceId: sources[0].id,
      sourceSelection: null,
      selectedTrackId: tracks[0].id,
      selectedClipIds: [selected.id],
      playhead: 0,
      loop: null,
      loopEnabled: false,
    })
    zoomToFit()
    // Let the sampler open at full-file zoom before marking a vocal phrase.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    if (useEditor.getState().activeSourceId === sources[0].id) {
      initial.setSourceSelection({ start: selected.offset, end: selected.offset + selected.duration })
    }
    initial.toast('Trust the Process is ready', 'success', 'Five stems. Play, cut and rearrange the mix.')
  } finally {
    jobs.forEach((id) => initial.removeImportJob(id))
  }
}
