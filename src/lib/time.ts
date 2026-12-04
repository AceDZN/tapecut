/** 83.456 -> "1:23.45" ; with hours when needed. */
export function formatTime(seconds: number, opts: { precision?: 0 | 1 | 2 | 3 } = {}): string {
  const precision = opts.precision ?? 2
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const secStr =
    precision === 0
      ? String(Math.floor(sec)).padStart(2, '0')
      : sec.toFixed(precision).padStart(3 + precision, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${secStr}` : `${m}:${secStr}`
}

/** 4.2 -> "4.2s", 75 -> "1m 15s", 3700 -> "1h 01m" */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, seconds)
  if (s < 10) return `${s.toFixed(1)}s`
  if (s < 60) return `${Math.round(s)}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s`
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** Linear gain -> "-6.0 dB" / "-∞ dB". */
export function formatDb(gain: number): string {
  if (gain <= 0.0001) return '-∞ dB'
  const db = 20 * Math.log10(gain)
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
