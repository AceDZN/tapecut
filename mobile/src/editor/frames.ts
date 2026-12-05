import {MAX_PROJECT_FRAMES, RATE} from '../model';

export {RATE};
export const MIN_CLIP = 960;
export const MAX_ARRANGEMENT = MAX_PROJECT_FRAMES;
export const INITIAL_VIEW = 12 * RATE;
export const STEPS = [48, 480, 4800] as const;
export type Interval = {start: number; end: number};

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function clampFrame(value: number, min: number, max: number) {
  return clamp(Math.round(value), min, Math.max(min, max));
}

export function frameTime(frames: number) {
  const milliseconds = Math.round(Math.max(0, frames) / 48);
  const minutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.floor(milliseconds / 1000) % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds % 1000).padStart(3, '0')}`;
}

export function parseTime(input: string) {
  const match = /^(?:(\d+):([0-5]?\d)|(\d+))(?:[.,](\d{1,3}))?$/.exec(input.trim());
  if (!match) return null;
  const [, minutes, seconds, absoluteSeconds, fraction] = match;
  const wholeSeconds = Number(minutes ?? 0) * 60 + Number(seconds ?? absoluteSeconds);
  const frames = wholeSeconds * RATE + Number((fraction ?? '').padEnd(3, '0')) * 48;
  return Number.isSafeInteger(frames) ? frames : null;
}

export function initialSelection(frames: number): Interval {
  return {start: 0, end: Math.min(frames, RATE * 10)};
}

export const SAMPLER_FOCUS_SPAN = 16 * RATE;

export function samplerFocusViewport(selection: Interval, duration: number): Interval {
  const span = Math.min(duration, SAMPLER_FOCUS_SPAN);
  const padding = Math.max(0, span - (selection.end - selection.start)) / 2;
  const start = selection.start - padding;
  return fitViewport({start, end: start + span}, duration);
}

export function moveBoundary(
  range: Interval, boundary: keyof Interval, value: number,
  endLimit: number, minimum: number,
): Interval {
  return boundary === 'start'
    ? {...range, start: clampFrame(value, 0, range.end - minimum)}
    : {...range, end: clampFrame(value, range.start + minimum, endLimit)};
}

export function gainLabel(gain: number) {
  return gain <= 0 ? '−∞ dB' : `${(20 * Math.log10(gain)).toFixed(1)} dB`;
}

export function faderGain(progress: number, max: number) {
  if (progress <= 0) return 0;
  const db = progress < 0.64
    ? -60 + (progress / 0.64) * 60
    : ((progress - 0.64) / 0.36) * 20 * Math.log10(max);
  return 10 ** (db / 20);
}

export function faderPosition(gain: number, max: number) {
  const db = 20 * Math.log10(gain);
  if (db <= 0) return clamp(((db + 60) / 60) * 0.64, 0, 0.64);
  return clamp(0.64 + (db / (20 * Math.log10(max))) * 0.36, 0.64, 1);
}

export function fitViewport(range: Interval, duration: number): Interval {
  const limit = Math.max(duration, 1);
  const span = clampFrame(range.end - range.start, 1, limit);
  const start = clampFrame(range.start, 0, limit - span);
  return {start, end: start + span};
}

/** Resample evenly indexed source magnitudes using the maximum in each displayed bucket. */
function visiblePeaks(peaks: readonly number[], duration: number, range: Interval, count: number) {
  return Array.from({length: count}, (_, index) => {
    const start = range.start + (index * (range.end - range.start)) / count;
    const end = range.start + ((index + 1) * (range.end - range.start)) / count;
    const first = clamp(Math.floor((start / duration) * peaks.length), 0, peaks.length - 1);
    const last = clamp(Math.ceil((end / duration) * peaks.length), first + 1, peaks.length);
    let max = 0;
    for (let peak = first; peak < last; peak++) {
      const magnitude = peaks[peak];
      if (Number.isFinite(magnitude)) max = Math.max(max, magnitude);
    }
    return clamp(max, 0, 1);
  });
}

export function waveformPath(
  peaks: readonly number[], duration: number, visible: Interval, width: number, height: number,
) {
  if (!peaks.length || duration < 1 || visible.end <= visible.start || width <= 0) return '';
  const samples = visiblePeaks(peaks, duration, visible, Math.min(540, Math.max(2, Math.round(width / 1.6))));
  const points = samples.map((strength, index) => ({
    x: ((index / (samples.length - 1)) * width).toFixed(2),
    dy: Math.max(height * 0.004, strength * height * 0.46),
  }));
  const top = points.map(({x, dy}) => `${x} ${(height / 2 - dy).toFixed(2)}`);
  const bottom = points.reverse().map(({x, dy}) => `${x} ${(height / 2 + dy).toFixed(2)}`);
  return `M${[...top, ...bottom].join('L')}Z`;
}
