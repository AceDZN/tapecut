import { clear, createStore, del, get, keys, set } from 'idb-keyval'
import { shallow } from 'zustand/shallow'
import { decodeToSource, type SourceMeta } from '../audio/import'
import { uid, useEditor, type EditorState } from '../store'
import type { Clip, TimeRange, Track } from '../types'

const db = createStore('tapecut', 'project')
const PROJECT_KEY = 'project'
const FILE_PREFIX = 'file:'
const fileKey = (id: string) => `${FILE_PREFIX}${id}`
const SAVE_DEBOUNCE_MS = 500

interface SavedProject {
  version: 1
  sources: SourceMeta[]
  activeSourceId: string | null
  tracks: Track[]
  clips: Record<string, Clip>
  masterVolume: number
  pxPerSec: number
  snapEnabled: boolean
  loop: TimeRange | null
  loopEnabled: boolean
}

const store = useEditor.getState

let initPromise: Promise<void> | null = null

/** Restore the saved project, then keep saving changes. Idempotent. */
export function initPersistence(): Promise<void> {
  return (initPromise ??= init())
}

async function init(): Promise<void> {
  let stored = new Set<string>()
  let storageOk = true
  try {
    stored = await storedFileIds()
    await restore(stored)
  } catch (err) {
    storageOk = false
    console.error('Restore failed', err)
    store().toast("Couldn't restore your last session.", 'error', 'Your files are safe on disk — import them again to continue.')
  } finally {
    store().setHydrated()
  }
  // Only start saving after hydration so a slow restore can't overwrite the saved project.
  if (storageOk) startSaving(stored, true)
  else if (await storageWorks()) startSaving(stored, false)
}

async function storageWorks(): Promise<boolean> {
  try {
    await keys(db)
    return true
  } catch {
    return false
  }
}

async function storedFileIds(): Promise<Set<string>> {
  const all = await keys<IDBValidKey>(db)
  const ids = new Set<string>()
  for (const k of all) if (typeof k === 'string' && k.startsWith(FILE_PREFIX)) ids.add(k.slice(FILE_PREFIX.length))
  return ids
}

async function restore(stored: Set<string>): Promise<void> {
  const project = await get<SavedProject>(PROJECT_KEY, db)
  if (!project || project.version !== 1) return

  const jobs = project.sources.map((meta) => ({ meta, jobId: uid() }))
  for (const { meta, jobId } of jobs) {
    store().upsertImportJob({ id: jobId, name: meta.name, stage: 'reading', progress: null })
  }

  const restored = new Set<string>()
  const failed: string[] = []
  for (const { meta, jobId } of jobs) {
    try {
      if (store().sources[meta.id]) {
        restored.add(meta.id)
        continue
      }
      const blob = stored.has(meta.id) ? await get<Blob>(fileKey(meta.id), db) : undefined
      if (!blob) {
        failed.push(meta.name)
        continue
      }
      const source = await decodeToSource(blob, meta, jobId)
      store().addSource(source)
      restored.add(meta.id)
    } catch (err) {
      console.error(`Couldn't restore ${meta.name}`, err)
      failed.push(meta.name)
    } finally {
      store().removeImportJob(jobId)
    }
  }

  const trackIds = new Set(project.tracks.map((t) => t.id))
  const clips: Record<string, Clip> = {}
  for (const c of Object.values(project.clips ?? {})) {
    if (restored.has(c.sourceId) && trackIds.has(c.trackId)) clips[c.id] = c
  }
  store().hydrate({
    tracks: project.tracks,
    clips,
    masterVolume: project.masterVolume,
    pxPerSec: project.pxPerSec,
    snapEnabled: project.snapEnabled,
    loop: project.loop,
    loopEnabled: project.loopEnabled,
  })
  if (project.activeSourceId && restored.has(project.activeSourceId)) store().setActiveSource(project.activeSourceId)

  if (failed.length) {
    store().toast(
      failed.length === 1 ? `Couldn't restore ${failed[0]}.` : `Couldn't restore ${failed.length} files.`,
      'error',
      `Clips using ${failed.length === 1 ? 'it' : 'them'} were removed. Import the file again to use it.`,
    )
  }
}

// ------------------------------------------------------------------ saving

function isQuotaError(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null
  return e?.name === 'QuotaExceededError' || /quota/i.test(e?.message ?? '')
}

const persistedSlice = (s: EditorState) => [
  s.sources,
  s.tracks,
  s.clips,
  s.masterVolume,
  s.pxPerSec,
  s.snapEnabled,
  s.loop,
  s.loopEnabled,
  s.activeSourceId,
]

/** `saveNow`: write once right away (false after a failed restore, so we only overwrite on a real edit). */
function startSaving(initiallyStored: Set<string>, saveNow: boolean) {
  /** Source ids whose file blob is in the DB. */
  const written = new Set(initiallyStored)
  /** Sources we already warned about (don't retry / re-toast every save). */
  const blobFailed = new Set<string>()
  let projectWarned = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let running: Promise<void> | null = null
  let again = false

  async function save() {
    const s = store()
    if (!s.sourceOrder.length && !Object.keys(s.clips).length) {
      // Nothing worth keeping (e.g. after resetProject): clear everything.
      await clear(db)
      written.clear()
      blobFailed.clear()
      return
    }

    for (const id of s.sourceOrder) {
      const src = s.sources[id]
      if (!src || written.has(id) || blobFailed.has(id)) continue
      try {
        await set(fileKey(id), src.file, db)
        written.add(id)
      } catch (err) {
        blobFailed.add(id)
        if (isQuotaError(err)) store().toast(`Couldn't save ${src.name} for next time — storage is full.`, 'error')
        else console.error('Saving file failed', err)
      }
    }
    for (const id of [...written]) {
      if (s.sources[id]) continue
      await del(fileKey(id), db).catch((err) => console.error('Deleting file failed', err))
      written.delete(id)
    }
    for (const id of [...blobFailed]) if (!s.sources[id]) blobFailed.delete(id)

    const project: SavedProject = {
      version: 1,
      sources: s.sourceOrder
        .map((id) => s.sources[id])
        .filter(Boolean)
        .map(({ id, name, kind, size, addedAt }) => ({ id, name, kind, size, addedAt })),
      activeSourceId: s.activeSourceId,
      tracks: s.tracks,
      clips: s.clips,
      masterVolume: s.masterVolume,
      pxPerSec: s.pxPerSec,
      snapEnabled: s.snapEnabled,
      loop: s.loop,
      loopEnabled: s.loopEnabled,
    }
    try {
      await set(PROJECT_KEY, project, db)
      projectWarned = false
    } catch (err) {
      if (isQuotaError(err)) {
        if (!projectWarned) store().toast("Couldn't save your project for next time — storage is full.", 'error')
        projectWarned = true
      } else console.error('Saving project failed', err)
    }
  }

  function flush() {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (running) {
      again = true
      return
    }
    running = save()
      .catch((err) => console.error('Save failed', err))
      .finally(() => {
        running = null
        if (again) {
          again = false
          flush()
        }
      })
  }

  function schedule() {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(flush, SAVE_DEBOUNCE_MS)
  }

  useEditor.subscribe(persistedSlice, schedule, { equalityFn: shallow })
  // Don't lose the last half second of edits when the tab goes away.
  const flushIfPending = () => {
    if (timer !== null) flush()
  }
  addEventListener('pagehide', flushIfPending)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushIfPending()
  })
  // Persist whatever changed while we were restoring (e.g. files imported meanwhile).
  if (saveNow) schedule()
}
