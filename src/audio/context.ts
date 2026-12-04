let ctx: AudioContext | null = null

/**
 * The one realtime AudioContext shared by import (decoding) and the engine.
 * Created lazily: browsers only let it run after a user gesture, but creating
 * it earlier is fine (it starts suspended and can still decode).
 */
export function getAudioContext(): AudioContext {
  if (!ctx || ctx.state === 'closed') {
    ctx = new AudioContext({ latencyHint: 'interactive' })
  }
  return ctx
}

export function hasAudioContext(): boolean {
  return ctx !== null && ctx.state !== 'closed'
}

/** Resume after a user gesture. Safe to call often; never rejects. */
export function resumeAudioContext(): void {
  const c = getAudioContext()
  if (c.state !== 'running') c.resume().catch(() => {})
}
