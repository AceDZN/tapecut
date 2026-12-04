import { useEffect, useRef, useState } from 'react'
import { useEditor } from '../../store'
import { formatDb } from '../../lib/time'
import { GainSlider } from './GainSlider'

/** Inline controls for the single selected clip. Space is always reserved so the toolbar never jumps. */
export function ClipInspector() {
  const id = useEditor((s) => (s.selectedClipIds.length === 1 ? s.selectedClipIds[0] : null))
  const clip = useEditor((s) => (id ? s.clips[id] : undefined))
  const color = useEditor((s) => (clip ? s.tracks.find((t) => t.id === clip.trackId)?.color : undefined))

  return (
    <div className="tl-inspector" data-visible={clip ? 'true' : 'false'} aria-hidden={!clip}>
      {clip && (
        <>
          <div className="tl-inspector__name" title={clip.name}>
            <span className="tl-inspector__dot" style={{ background: color }} />
            <span className="tl-inspector__label">{clip.name}</span>
          </div>
          <div className="tl-inspector__field">
            <span className="tl-inspector__key">Gain</span>
            <GainSlider
              className="tl-inspector__slider"
              gain={clip.gain}
              max={2}
              color={color}
              label="Clip gain"
              onBegin={() => useEditor.getState().pushHistory()}
              onChange={(g) => useEditor.getState().updateClip(clip.id, { gain: g })}
            />
            <span className="tl-inspector__value mono">{formatDb(clip.gain)}</span>
          </div>
          <div className="tl-inspector__field">
            <span className="tl-inspector__key">Fade in</span>
            <SecondsField
              value={clip.fadeIn}
              label="Fade in length"
              onCommit={(v) => useEditor.getState().updateClip(clip.id, { fadeIn: Math.min(v, clip.duration - clip.fadeOut) })}
            />
          </div>
          <div className="tl-inspector__field">
            <span className="tl-inspector__key">Fade out</span>
            <SecondsField
              value={clip.fadeOut}
              label="Fade out length"
              onCommit={(v) => useEditor.getState().updateClip(clip.id, { fadeOut: Math.min(v, clip.duration - clip.fadeIn) })}
            />
          </div>
        </>
      )}
    </div>
  )
}

interface FieldProps {
  value: number
  label: string
  onCommit: (v: number) => void
}

/** Compact seconds input: type + Enter, or ArrowUp/Down (Shift = ×10). Each commit is one undo step. */
function SecondsField({ value, label, onCommit }: FieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const shown = draft ?? value.toFixed(2)

  // Drop a stale draft if the value changes underneath (undo, handle drag).
  useEffect(() => {
    if (document.activeElement !== ref.current) setDraft(null)
  }, [value])

  const commit = (v: number) => {
    if (!Number.isFinite(v)) return
    const next = Math.max(0, Math.round(v * 1000) / 1000)
    if (Math.abs(next - value) < 1e-6) return
    useEditor.getState().pushHistory()
    onCommit(next)
  }

  return (
    <label className="tl-seconds">
      <input
        ref={ref}
        className="tl-seconds__input mono"
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={() => {
          if (draft != null) commit(parseFloat(draft))
          setDraft(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            setDraft(null)
            requestAnimationFrame(() => ref.current?.blur())
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const step = (e.shiftKey ? 0.5 : 0.05) * (e.key === 'ArrowUp' ? 1 : -1)
            const base = draft != null ? parseFloat(draft) || 0 : value
            setDraft(null)
            commit(base + step)
          }
        }}
      />
      <span className="tl-seconds__unit">s</span>
    </label>
  )
}
