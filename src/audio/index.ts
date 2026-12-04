/**
 * PUBLIC AUDIO API — the contract the UI codes against.
 *
 * The UI imports ONLY from 'src/audio' (this file). Implementations live in
 * sibling files (engine.ts, import.ts, export.ts, waveform.ts, ...).
 * Signatures here are frozen; implementations may add internals freely.
 */
import type { ExportOptions, Source, TimeRange } from '../types'

export interface Levels {
  /** Linear peak 0..1+ for left / right over the last analysis window. */
  left: number
  right: number
}

export interface Engine {
  /** Start timeline playback from `from` (default: store.playhead). Resumes the AudioContext. */
  play(from?: number): void
  /** Stop playback and park the playhead where it currently is. */
  pause(): void
  /** Stop playback and return the playhead to where playback started. */
  stop(): void
  /** play() / pause() toggle. */
  toggle(): void
  /** Move the playhead; keeps playing from the new spot if already playing. */
  seek(t: number): void
  /** Live timeline position in seconds (== store.playhead when not playing). Cheap; call per frame. */
  getTime(): number

  /** Audition part of a source (sampler panel). Stops timeline playback first. */
  previewSource(sourceId: string, range?: TimeRange | null, opts?: { loop?: boolean }): void
  stopPreview(): void
  /** Source-time position of the running preview, or null when not previewing. Cheap; call per frame. */
  getPreviewTime(): number | null
  /** Id of the source being previewed, or null. */
  getPreviewSourceId(): string | null
  /** Subscribe to preview start/stop. Returns unsubscribe. */
  onPreviewChange(cb: () => void): () => void

  /** Post-fader output levels for meters. Zeros when silent. Cheap; call per frame. */
  getMasterLevels(): Levels
  getTrackLevels(trackId: string): Levels
}

export interface DrawWaveformOptions {
  /** Part of the source to draw, in seconds. */
  offset: number
  duration: number
  /** Destination rect in CSS pixels (ctx is assumed already scaled for devicePixelRatio). */
  x: number
  y: number
  width: number
  height: number
  color: string
  /** Vertical scale multiplier, e.g. clip gain (default 1). */
  gain?: number
}

export { engine } from './engine'
/** Decode files (audio or video), build peaks, add them to the store. Reports progress via store.importJobs and failures via store.toast. Never throws. */
export { importFiles, ACCEPTED_EXTENSIONS, ACCEPT_ATTR } from './import'
/** Import one file under an existing import job id, reporting the outcome instead of toasting. Never throws. */
export { importFileAsJob, type ImportOutcome } from './import'
/** Render the timeline offline and encode it. `onProgress` gets 0..1. Rejects with a user-readable Error message; rejects with name 'AbortError' when the signal aborts. */
export { exportProject, downloadBlob } from './export'
/** Draw a min/max waveform for part of a source into a 2D canvas context. */
export { drawWaveform } from './waveform'

export type ExportProject = (
  options: ExportOptions,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
) => Promise<Blob>
export type ImportFiles = (files: File[] | FileList) => Promise<Source[]>
