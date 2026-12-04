import { useRef, type CSSProperties } from 'react'
import { detentUnity, gainToPos, posToGain } from './math'

interface Props {
  gain: number
  max: number
  color?: string
  label: string
  /** Called once per gesture, right before its first change; use it to pushHistory(). */
  onBegin?: () => void
  onChange: (gain: number) => void
  className?: string
}

const STEPS = 1000

/**
 * Range input on a power taper (unity sits ~80% up) with a detent at 0 dB.
 * Double-click resets to unity.
 */
export function GainSlider({ gain, max, color, label, onBegin, onChange, className }: Props) {
  // History is pushed lazily on the first real change, so a click that changes nothing adds no undo step.
  const armed = useRef(false)
  const change = (g: number) => {
    if (Math.abs(g - gain) < 1e-6) return
    if (armed.current) {
      armed.current = false
      onBegin?.()
    }
    onChange(g)
  }
  const pos = gainToPos(gain, max)
  const style = {
    '--fill': `${pos * 100}%`,
    ...(color ? { '--slider-color': color } : {}),
  } as CSSProperties
  return (
    <input
      type="range"
      className={`slider${className ? ` ${className}` : ''}`}
      min={0}
      max={STEPS}
      step={1}
      value={Math.round(pos * STEPS)}
      style={style}
      aria-label={label}
      aria-valuetext={gainLabel(gain)}
      onPointerDown={() => {
        armed.current = true
      }}
      onKeyDown={(e) => {
        if (/^(Arrow|Page|Home|End)/.test(e.key)) armed.current = true
      }}
      onChange={(e) => change(detentUnity(posToGain(Number(e.currentTarget.value) / STEPS, max)))}
      onDoubleClick={() => {
        armed.current = true
        change(1)
      }}
    />
  )
}

function gainLabel(g: number) {
  if (g <= 0.0001) return 'silent'
  const db = 20 * Math.log10(g)
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`
}
