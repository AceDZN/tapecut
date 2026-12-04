import { useEffect, useRef } from 'react'

/**
 * One shared requestAnimationFrame loop for every per-frame reader in the
 * timeline (playhead, time readout, meters), so N meters cost one rAF.
 */
type FrameCb = (now: number) => void

const subscribers = new Set<FrameCb>()
let raf = 0

function tick(now: number) {
  raf = 0
  for (const cb of subscribers) cb(now)
  if (subscribers.size && !raf) raf = requestAnimationFrame(tick)
}

export function onFrame(cb: FrameCb): () => void {
  subscribers.add(cb)
  if (!raf) raf = requestAnimationFrame(tick)
  return () => {
    subscribers.delete(cb)
    if (!subscribers.size && raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }
}

/** Run `cb` every animation frame while mounted. Always calls the latest `cb`. */
export function useFrame(cb: FrameCb) {
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => onFrame((now) => ref.current(now)), [])
}
