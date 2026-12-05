import demo from '../../../packages/demo/trust-the-process.json'
import { decodeToSource } from '../../audio/import'
import { uid, useEditor } from '../../store'
import type { Clip, Source, Track } from '../../types'
import { zoomToFit } from '../timeline/view'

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
  const jobs = demo.stems.map(() => uid())
  // Loading yields to network/decoding. An import, reset or track edit wins
  // over the demo, including edits made before the first stem has decoded.
  const untouched = () => {
    const state = useEditor.getState()
    return state.sourceOrder.length === 0 && state.clips === initial.clips && state.tracks === initial.tracks &&
      state.importJobs.every((job) => jobs.includes(job.id))
  }

  const sources: Source[] = []
  try {
    for (const [index, stem] of demo.stems.entries()) {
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

    const tracks: Track[] = demo.stems.map((stem) => ({
      id: uid(), name: stem.name, color: stem.color, volume: stem.volume, muted: false, solo: false,
    }))
    const clips: Record<string, Clip> = {}
    for (const [index, stem] of demo.stems.entries()) {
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
    initial.toast(demo.name + ' is ready', 'success', 'Five stems. Play, cut and rearrange the mix.')
  } finally {
    jobs.forEach((id) => initial.removeImportJob(id))
  }
}
