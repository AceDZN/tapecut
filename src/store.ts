import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import {
  MAX_PX_PER_SEC,
  MIN_CLIP_DURATION,
  MIN_PX_PER_SEC,
  TRACK_COLORS,
  type Clip,
  type ImportJob,
  type Source,
  type TimeRange,
  type Toast,
  type Track,
} from './types'

/**
 * Single source of truth for the editor.
 *
 * Conventions
 * - `playhead` is the PARKED position. While playing, the live position comes
 *   from `engine.getTime()`; the engine writes `playhead` back on pause/stop/seek.
 *   Never write the playhead into the store every animation frame.
 * - Discrete edits (add/remove/split/duplicate) record undo history themselves.
 * - Continuous gestures (dragging a clip, a volume slider) call `pushHistory()`
 *   ONCE at gesture start, then call `updateClip`/`updateTrack` freely.
 */

export const uid = () => crypto.randomUUID().slice(0, 8)

interface Snapshot {
  tracks: Track[]
  clips: Record<string, Clip>
}

const HISTORY_LIMIT = 100

export interface EditorState {
  // ---- media
  sources: Record<string, Source>
  sourceOrder: string[]
  importJobs: ImportJob[]
  /** Source shown in the sampler panel. */
  activeSourceId: string | null
  /** Range selected in the sampler, in source seconds. */
  sourceSelection: TimeRange | null

  // ---- arrangement
  tracks: Track[]
  clips: Record<string, Clip>
  selectedClipIds: string[]
  selectedTrackId: string | null

  // ---- transport / view
  playhead: number
  isPlaying: boolean
  loop: TimeRange | null
  loopEnabled: boolean
  masterVolume: number
  pxPerSec: number
  snapEnabled: boolean

  // ---- misc
  toasts: Toast[]
  past: Snapshot[]
  future: Snapshot[]
  /** True once persistence has finished restoring (or found nothing). */
  hydrated: boolean

  // ---- actions: media
  addSource: (source: Source) => void
  /** Removes the source and every clip that uses it. Clears undo history. */
  removeSource: (id: string) => void
  setActiveSource: (id: string | null) => void
  setSourceSelection: (range: TimeRange | null) => void
  upsertImportJob: (job: ImportJob) => void
  removeImportJob: (id: string) => void

  // ---- actions: tracks
  addTrack: (partial?: Partial<Track>) => Track
  removeTrack: (id: string) => void
  /** No history. Call pushHistory() at gesture start if it should be undoable. */
  updateTrack: (id: string, patch: Partial<Track>) => void
  selectTrack: (id: string | null) => void

  // ---- actions: clips
  /**
   * Place (part of) a source on the timeline. Defaults: whole source, at the
   * playhead, on the selected track (else first track, else a new track).
   * Selects the new clip. Records history.
   */
  addClipFromSource: (
    sourceId: string,
    opts?: { trackId?: string; start?: number; range?: TimeRange | null },
  ) => Clip | null
  /** No history. Values are clamped to stay valid against the source. */
  updateClip: (id: string, patch: Partial<Clip>) => void
  removeClips: (ids: string[]) => void
  /** Duplicates each clip right after itself; selects the copies. */
  duplicateClips: (ids: string[]) => void
  /**
   * Split at timeline time `at`. Targets the selected clips that span `at`,
   * or, when none of the selection spans it, every clip that spans it.
   */
  splitAt: (at: number) => void
  selectClips: (ids: string[], additive?: boolean) => void
  clearSelection: () => void

  // ---- actions: transport / view
  setPlayhead: (t: number) => void
  setPlaying: (playing: boolean) => void
  setLoop: (range: TimeRange | null) => void
  setLoopEnabled: (enabled: boolean) => void
  setMasterVolume: (v: number) => void
  setPxPerSec: (v: number) => void
  setSnapEnabled: (v: boolean) => void

  // ---- actions: history
  pushHistory: () => void
  undo: () => void
  redo: () => void

  // ---- actions: misc
  toast: (message: string, kind?: Toast['kind'], detail?: string) => void
  dismissToast: (id: string) => void
  /** Used by persistence to restore a saved project. */
  hydrate: (data: Partial<Pick<EditorState,
    'tracks' | 'clips' | 'masterVolume' | 'pxPerSec' | 'snapEnabled' | 'loop' | 'loopEnabled'>>) => void
  setHydrated: () => void
  /** Wipes everything (sources, tracks, clips, history). */
  resetProject: () => void
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function makeTrack(index: number, partial?: Partial<Track>): Track {
  return {
    id: uid(),
    name: `Track ${index + 1}`,
    volume: 1,
    muted: false,
    solo: false,
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    ...partial,
  }
}

/** Keep a clip valid against its source after any patch. */
function normalizeClip(clip: Clip, source: Source | undefined): Clip {
  const srcDur = source?.duration ?? Infinity
  const offset = clamp(clip.offset, 0, Math.max(0, srcDur - MIN_CLIP_DURATION))
  const duration = clamp(clip.duration, MIN_CLIP_DURATION, Math.max(MIN_CLIP_DURATION, srcDur - offset))
  let fadeIn = clamp(clip.fadeIn, 0, duration)
  let fadeOut = clamp(clip.fadeOut, 0, duration)
  if (fadeIn + fadeOut > duration) {
    const k = duration / (fadeIn + fadeOut)
    fadeIn *= k
    fadeOut *= k
  }
  return {
    ...clip,
    start: Math.max(0, clip.start),
    offset,
    duration,
    fadeIn,
    fadeOut,
    gain: clamp(clip.gain, 0, 2),
  }
}

const initialTracks = (): Track[] => [makeTrack(0), makeTrack(1)]

export const useEditor = create<EditorState>()(
  subscribeWithSelector((set, get) => {
    const snapshot = (): Snapshot => ({ tracks: get().tracks, clips: get().clips })

    const record = () =>
      set((s) => ({ past: [...s.past, snapshot()].slice(-HISTORY_LIMIT), future: [] }))

    return {
      sources: {},
      sourceOrder: [],
      importJobs: [],
      activeSourceId: null,
      sourceSelection: null,

      tracks: initialTracks(),
      clips: {},
      selectedClipIds: [],
      selectedTrackId: null,

      playhead: 0,
      isPlaying: false,
      loop: null,
      loopEnabled: false,
      masterVolume: 1,
      pxPerSec: 80,
      snapEnabled: true,

      toasts: [],
      past: [],
      future: [],
      hydrated: false,

      // ---------------------------------------------------------------- media
      addSource: (source) =>
        set((s) => ({
          sources: { ...s.sources, [source.id]: source },
          sourceOrder: s.sourceOrder.includes(source.id) ? s.sourceOrder : [...s.sourceOrder, source.id],
          activeSourceId: s.activeSourceId ?? source.id,
        })),

      removeSource: (id) =>
        set((s) => {
          const { [id]: _removed, ...sources } = s.sources
          const clips: Record<string, Clip> = {}
          for (const c of Object.values(s.clips)) if (c.sourceId !== id) clips[c.id] = c
          const sourceOrder = s.sourceOrder.filter((x) => x !== id)
          const wasActive = s.activeSourceId === id
          return {
            sources,
            sourceOrder,
            clips,
            selectedClipIds: s.selectedClipIds.filter((cid) => clips[cid]),
            activeSourceId: wasActive ? (sourceOrder[0] ?? null) : s.activeSourceId,
            sourceSelection: wasActive ? null : s.sourceSelection,
            past: [],
            future: [],
          }
        }),

      setActiveSource: (id) =>
        set((s) => (s.activeSourceId === id ? s : { activeSourceId: id, sourceSelection: null })),

      setSourceSelection: (range) => {
        if (!range) return set({ sourceSelection: null })
        const start = Math.max(0, Math.min(range.start, range.end))
        const end = Math.max(range.start, range.end)
        set({ sourceSelection: { start, end } })
      },

      upsertImportJob: (job) =>
        set((s) => ({
          importJobs: s.importJobs.some((j) => j.id === job.id)
            ? s.importJobs.map((j) => (j.id === job.id ? job : j))
            : [...s.importJobs, job],
        })),

      removeImportJob: (id) => set((s) => ({ importJobs: s.importJobs.filter((j) => j.id !== id) })),

      // --------------------------------------------------------------- tracks
      addTrack: (partial) => {
        record()
        // Pick the first palette color not in use so tracks stay distinguishable.
        const used = new Set(get().tracks.map((t) => t.color))
        const free = TRACK_COLORS.find((c) => !used.has(c))
        const track = makeTrack(get().tracks.length, { ...(free ? { color: free } : {}), ...partial })
        set((s) => ({ tracks: [...s.tracks, track], selectedTrackId: track.id }))
        return track
      },

      removeTrack: (id) => {
        record()
        set((s) => {
          const clips: Record<string, Clip> = {}
          for (const c of Object.values(s.clips)) if (c.trackId !== id) clips[c.id] = c
          return {
            tracks: s.tracks.filter((t) => t.id !== id),
            clips,
            selectedClipIds: s.selectedClipIds.filter((cid) => clips[cid]),
            selectedTrackId: s.selectedTrackId === id ? null : s.selectedTrackId,
          }
        })
      },

      updateTrack: (id, patch) =>
        set((s) => ({
          tracks: s.tracks.map((t) =>
            t.id === id
              ? { ...t, ...patch, volume: clamp(patch.volume ?? t.volume, 0, 1.5) }
              : t,
          ),
        })),

      selectTrack: (id) => set({ selectedTrackId: id }),

      // ---------------------------------------------------------------- clips
      addClipFromSource: (sourceId, opts) => {
        const s = get()
        const source = s.sources[sourceId]
        if (!source) return null
        record()

        let trackId = opts?.trackId
        if (!trackId || !s.tracks.some((t) => t.id === trackId)) {
          trackId = s.selectedTrackId ?? s.tracks[0]?.id
        }
        let tracks = get().tracks
        if (!trackId) {
          const track = makeTrack(tracks.length)
          tracks = [...tracks, track]
          trackId = track.id
        }

        const range = opts?.range ?? null
        const offset = range ? clamp(range.start, 0, source.duration) : 0
        const end = range ? clamp(range.end, offset, source.duration) : source.duration
        const base = source.name.replace(/\.[^.]+$/, '')

        const clip = normalizeClip(
          {
            id: uid(),
            sourceId,
            trackId,
            name: base,
            start: Math.max(0, opts?.start ?? s.playhead),
            offset,
            duration: end - offset,
            gain: 1,
            fadeIn: 0,
            fadeOut: 0,
          },
          source,
        )
        set((st) => ({
          tracks,
          clips: { ...st.clips, [clip.id]: clip },
          selectedClipIds: [clip.id],
          selectedTrackId: trackId!,
        }))
        return clip
      },

      updateClip: (id, patch) =>
        set((s) => {
          const clip = s.clips[id]
          if (!clip) return s
          const next = normalizeClip({ ...clip, ...patch }, s.sources[clip.sourceId])
          return { clips: { ...s.clips, [id]: next } }
        }),

      removeClips: (ids) => {
        if (!ids.length) return
        record()
        set((s) => {
          const clips = { ...s.clips }
          for (const id of ids) delete clips[id]
          return { clips, selectedClipIds: s.selectedClipIds.filter((id) => clips[id]) }
        })
      },

      duplicateClips: (ids) => {
        const s = get()
        const originals = ids.map((id) => s.clips[id]).filter(Boolean)
        if (!originals.length) return
        record()
        const copies = originals.map((c) => ({ ...c, id: uid(), start: c.start + c.duration }))
        set((st) => {
          const clips = { ...st.clips }
          for (const c of copies) clips[c.id] = c
          return { clips, selectedClipIds: copies.map((c) => c.id) }
        })
      },

      splitAt: (at) => {
        const s = get()
        const spans = (c: Clip) =>
          at > c.start + MIN_CLIP_DURATION && at < c.start + c.duration - MIN_CLIP_DURATION
        const selected = s.selectedClipIds.map((id) => s.clips[id]).filter((c) => c && spans(c))
        const targets = selected.length ? selected : Object.values(s.clips).filter(spans)
        if (!targets.length) return
        record()
        set((st) => {
          const clips = { ...st.clips }
          const rightIds: string[] = []
          for (const c of targets) {
            const leftDur = at - c.start
            const left: Clip = { ...c, duration: leftDur, fadeOut: 0, fadeIn: Math.min(c.fadeIn, leftDur) }
            const rightDur = c.duration - leftDur
            const right: Clip = {
              ...c,
              id: uid(),
              start: at,
              offset: c.offset + leftDur,
              duration: rightDur,
              fadeIn: 0,
              fadeOut: Math.min(c.fadeOut, rightDur),
            }
            clips[left.id] = left
            clips[right.id] = right
            rightIds.push(right.id)
          }
          return { clips, selectedClipIds: rightIds }
        })
      },

      selectClips: (ids, additive = false) =>
        set((s) => {
          if (!additive) return { selectedClipIds: ids }
          const next = new Set(s.selectedClipIds)
          for (const id of ids) next.has(id) ? next.delete(id) : next.add(id)
          return { selectedClipIds: [...next] }
        }),

      clearSelection: () => set({ selectedClipIds: [] }),

      // ------------------------------------------------------ transport / view
      setPlayhead: (t) => set({ playhead: Math.max(0, t) }),
      setPlaying: (isPlaying) => set({ isPlaying }),
      setLoop: (range) => {
        if (!range || Math.abs(range.end - range.start) < 0.01) return set({ loop: null, loopEnabled: false })
        set({
          loop: { start: Math.max(0, Math.min(range.start, range.end)), end: Math.max(range.start, range.end) },
        })
      },
      setLoopEnabled: (loopEnabled) => set((s) => ({ loopEnabled: loopEnabled && !!s.loop })),
      setMasterVolume: (v) => set({ masterVolume: clamp(v, 0, 1.5) }),
      setPxPerSec: (v) => set({ pxPerSec: clamp(v, MIN_PX_PER_SEC, MAX_PX_PER_SEC) }),
      setSnapEnabled: (snapEnabled) => set({ snapEnabled }),

      // -------------------------------------------------------------- history
      pushHistory: record,

      undo: () =>
        set((s) => {
          const prev = s.past[s.past.length - 1]
          if (!prev) return s
          return {
            past: s.past.slice(0, -1),
            future: [{ tracks: s.tracks, clips: s.clips }, ...s.future],
            tracks: prev.tracks,
            clips: prev.clips,
            selectedClipIds: s.selectedClipIds.filter((id) => prev.clips[id]),
            selectedTrackId: prev.tracks.some((t) => t.id === s.selectedTrackId) ? s.selectedTrackId : null,
          }
        }),

      redo: () =>
        set((s) => {
          const next = s.future[0]
          if (!next) return s
          return {
            future: s.future.slice(1),
            past: [...s.past, { tracks: s.tracks, clips: s.clips }],
            tracks: next.tracks,
            clips: next.clips,
            selectedClipIds: s.selectedClipIds.filter((id) => next.clips[id]),
            selectedTrackId: next.tracks.some((t) => t.id === s.selectedTrackId) ? s.selectedTrackId : null,
          }
        }),

      // ----------------------------------------------------------------- misc
      toast: (message, kind = 'info', detail) => {
        const id = uid()
        set((s) => ({ toasts: [...s.toasts, { id, kind, message, detail }].slice(-4) }))
        setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : 3500)
      },

      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

      hydrate: (data) => set({ ...data, past: [], future: [], selectedClipIds: [] }),
      setHydrated: () => set({ hydrated: true }),

      resetProject: () =>
        set({
          sources: {},
          sourceOrder: [],
          importJobs: [],
          activeSourceId: null,
          sourceSelection: null,
          tracks: initialTracks(),
          clips: {},
          selectedClipIds: [],
          selectedTrackId: null,
          playhead: 0,
          isPlaying: false,
          loop: null,
          loopEnabled: false,
          past: [],
          future: [],
        }),
    }
  }),
)

// ------------------------------------------------------------------ selectors

/** End of the last clip, in seconds (0 for an empty project). */
export function getProjectDuration(state: Pick<EditorState, 'clips'> = useEditor.getState()): number {
  let end = 0
  for (const c of Object.values(state.clips)) end = Math.max(end, c.start + c.duration)
  return end
}

/** A track is audible unless muted, or unless another track is soloed. */
export function isTrackAudible(track: Track, tracks: Track[]): boolean {
  const anySolo = tracks.some((t) => t.solo)
  return anySolo ? track.solo : !track.muted
}
