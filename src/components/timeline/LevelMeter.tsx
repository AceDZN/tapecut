import { useRef } from 'react'
import type { Levels } from '../../audio'
import { useFrame } from './frame'
import { levelToPos } from './math'

interface Props {
  read: () => Levels
  orientation: 'horizontal' | 'vertical'
  className?: string
}

/** Meter ballistics, in meter-position units (0..1 spans 66 dB) per second. */
const RELEASE = 1.1
const PEAK_HOLD_MS = 900
const PEAK_FALL = 0.45

interface Channel {
  level: number
  peak: number
  peakAt: number
  /** Last values written to the DOM, to skip no-op writes when idle. */
  wLevel: number
  wPeak: number
}

const newChannel = (): Channel => ({ level: 0, peak: 0, peakAt: 0, wLevel: -1, wPeak: -1 })

/** Stereo peak meter: instant attack, smooth release, peak-hold tick that decays. */
export function LevelMeter({ read, orientation, className }: Props) {
  const fills = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  const peaks = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  const state = useRef({ ch: [newChannel(), newChannel()], last: 0 })
  const vertical = orientation === 'vertical'

  useFrame((now) => {
    const st = state.current
    const dt = st.last ? Math.min(0.1, (now - st.last) / 1000) : 0
    st.last = now
    let lv: Levels
    try {
      lv = read()
    } catch {
      lv = { left: 0, right: 0 }
    }
    const inputs = [lv.left, lv.right]
    for (let i = 0; i < 2; i++) {
      const c = st.ch[i]
      const pos = levelToPos(inputs[i])
      c.level = pos >= c.level ? pos : Math.max(pos, c.level - RELEASE * dt)
      if (pos >= c.peak) {
        c.peak = pos
        c.peakAt = now
      } else if (now - c.peakAt > PEAK_HOLD_MS) {
        c.peak = Math.max(c.level, c.peak - PEAK_FALL * dt)
      }
      const lvl = Math.round(c.level * 1000) / 1000
      const pk = Math.round(c.peak * 1000) / 1000
      const fill = fills[i].current
      const peak = peaks[i].current
      if (fill && lvl !== c.wLevel) {
        c.wLevel = lvl
        // The fill keeps a fixed gradient; a cover element hides the unlit part.
        fill.style.transform = vertical ? `scaleY(${1 - lvl})` : `scaleX(${1 - lvl})`
      }
      if (peak && pk !== c.wPeak) {
        c.wPeak = pk
        peak.style.opacity = pk > 0.01 ? '1' : '0'
        if (vertical) peak.style.bottom = `${pk * 100}%`
        else peak.style.left = `${pk * 100}%`
        peak.dataset.hot = pk >= 0.909 ? 'true' : 'false'
      }
    }
  })

  return (
    <div className={`tl-meter${className ? ` ${className}` : ''}`} data-o={vertical ? 'v' : 'h'} aria-hidden>
      {[0, 1].map((i) => (
        <div className="tl-meter__ch" key={i}>
          <div className="tl-meter__cover" ref={fills[i]} />
          <div className="tl-meter__peak" ref={peaks[i]} />
        </div>
      ))}
    </div>
  )
}
