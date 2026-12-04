/**
 * Core data model for Tapecut. This file is the shared contract between the
 * audio engine, the timeline and the app shell. All times are in SECONDS.
 */

export interface Peaks {
  /** How many source sample-frames one peak bucket covers. */
  samplesPerPeak: number
  /** Interleaved [min0, max0, min1, max1, ...] of the mono mix, values in -1..1. */
  data: Float32Array
}

/** An imported media file (audio, or the audio track of a video). */
export interface Source {
  id: string
  name: string
  kind: 'audio' | 'video'
  duration: number
  sampleRate: number
  channels: number
  /** Decoded audio. Never put this in history or persistence JSON. */
  buffer: AudioBuffer
  peaks: Peaks
  /** Original file, kept so the project can be restored after a reload. */
  file: Blob
  /** Bytes of the original file. */
  size: number
  addedAt: number
}

export interface Track {
  id: string
  name: string
  /** Linear gain, 0..1.5 (1 = unity). */
  volume: number
  muted: boolean
  solo: boolean
  /** One of TRACK_COLORS (a CSS color string). */
  color: string
}

/** A piece of a Source placed on a Track. */
export interface Clip {
  id: string
  sourceId: string
  trackId: string
  name: string
  /** Position on the timeline. */
  start: number
  /** Where in the source this clip begins. */
  offset: number
  /** Length of the clip. offset + duration never exceeds source.duration. */
  duration: number
  /** Linear gain, 0..2 (1 = unity). */
  gain: number
  /** Fade lengths; fadeIn + fadeOut never exceeds duration. */
  fadeIn: number
  fadeOut: number
}

export interface TimeRange {
  start: number
  end: number
}

export interface ImportJob {
  id: string
  name: string
  /** 0..1, or null when indeterminate (decoding gives no progress). */
  progress: number | null
  /**
   * File stages: reading → decoding → analyzing. A link import goes through
   * waiting → resolving → downloading → converting (on the download service)
   * and fetching (to the browser) first, under the same job id.
   */
  stage: 'reading' | 'decoding' | 'analyzing' | 'waiting' | 'resolving' | 'downloading' | 'converting' | 'fetching'
  /** The Library offers a cancel button on the row while this is set. */
  cancelable?: boolean
}

export interface Toast {
  id: string
  kind: 'info' | 'success' | 'error'
  message: string
  /** Optional secondary line. */
  detail?: string
}

export type ExportFormat = 'wav' | 'mp3'

export interface ExportOptions {
  format: ExportFormat
  /** kbps, mp3 only. */
  bitrate: 128 | 192 | 256 | 320
  /** Part of the timeline to render; null = whole project (0 .. project end). */
  range: TimeRange | null
  /** Peak-normalize the mix to -1 dBFS. */
  normalize: boolean
}

// None of these may sit near --accent (amber): selection must stay readable on every track.
export const TRACK_COLORS = [
  '#8b7cff', // violet
  '#3dd6c6', // teal
  '#ff6b9a', // pink
  '#5cb8ff', // sky
  '#9be36b', // lime
  '#ff8763', // coral
] as const

export const MIN_CLIP_DURATION = 0.02
export const MIN_PX_PER_SEC = 2
export const MAX_PX_PER_SEC = 2000
