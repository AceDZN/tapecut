import { drawWaveform, type DrawWaveformOptions } from '../../audio'
import type { Source } from '../../types'

/**
 * Single call site for the audio layer's drawWaveform, so a signature
 * mismatch at integration time is a one-line fix.
 */
export function paintWaveform(ctx: CanvasRenderingContext2D, source: Source, opts: DrawWaveformOptions) {
  drawWaveform(ctx, source, opts)
}

export const WAVE_COLOR = 'rgba(214, 219, 228, 0.82)'
export const WAVE_COLOR_DIM = 'rgba(214, 219, 228, 0.34)'
export const WAVE_ACCENT = '#ffb84d'
