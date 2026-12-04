import { memo, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Plus, X } from 'lucide-react'
import { isTrackAudible, useEditor } from '../../store'
import { engine } from '../../audio'
import { formatDb, formatDuration } from '../../lib/time'
import { LevelMeter } from './LevelMeter'
import { GainSlider } from './GainSlider'
import { toggleTrackMute, toggleTrackSolo } from './actions'

export function TrackHeaders() {
  const ids = useEditor(useShallow((s) => s.tracks.map((t) => t.id)))
  return (
    <div className="tl-headers">
      {ids.map((id, i) => (
        <TrackHeader key={id} id={id} index={i} />
      ))}
      <div className="tl-add-track">
        <button className="btn btn--ghost tl-add-track__btn" onClick={() => useEditor.getState().addTrack()}>
          <Plus />
          Add track
        </button>
      </div>
    </div>
  )
}

const TrackHeader = memo(function TrackHeader({ id, index }: { id: string; index: number }) {
  const track = useEditor((s) => s.tracks.find((t) => t.id === id))
  const selected = useEditor((s) => s.selectedTrackId === id)
  const audible = useEditor((s) => {
    const t = s.tracks.find((x) => x.id === id)
    return t ? isTrackAudible(t, s.tracks) : true
  })
  const stats = useEditor(
    useShallow((s) => {
      let count = 0
      let total = 0
      for (const c of Object.values(s.clips)) {
        if (c.trackId !== id) continue
        count++
        total += c.duration
      }
      return { count, total }
    }),
  )
  const readLevels = useCallback(() => engine.getTrackLevels(id), [id])

  if (!track) return null
  const s = useEditor.getState

  return (
    <div
      className="tl-th"
      data-selected={selected}
      data-audible={audible}
      style={{ '--c': track.color } as CSSProperties}
      onPointerDown={() => {
        if (!selected) s().selectTrack(id)
      }}
      aria-label={`Track ${index + 1}: ${track.name}`}
    >
      <div className="tl-th__row">
        <span className="tl-th__chip" aria-hidden />
        <TrackName id={id} name={track.name} />
        <button
          className="icon-btn tl-th__delete"
          aria-label={`Delete ${track.name}`}
          data-tip="Delete track"
          onClick={(e) => {
            e.stopPropagation()
            s().removeTrack(id)
          }}
        >
          <X />
        </button>
        <button
          className="tl-ms"
          data-kind="m"
          aria-pressed={track.muted}
          aria-label="Mute"
          data-tip="Mute  M"
          onClick={() => toggleTrackMute(id)}
        >
          M
        </button>
        <button
          className="tl-ms"
          data-kind="s"
          aria-pressed={track.solo}
          aria-label="Solo"
          data-tip="Solo"
          onClick={() => toggleTrackSolo(id)}
        >
          S
        </button>
      </div>

      <div className="tl-th__meta">
        {stats.count ? `${stats.count} clip${stats.count === 1 ? '' : 's'} · ${formatDuration(stats.total)}` : 'Empty'}
      </div>

      <div className="tl-th__row tl-th__vol">
        <GainSlider
          gain={track.volume}
          max={1.5}
          color={track.color}
          label={`${track.name} volume`}
          onBegin={() => s().pushHistory()}
          onChange={(v) => s().updateTrack(id, { volume: v })}
        />
        <span className="tl-th__db mono">{formatDb(track.volume)}</span>
      </div>

      <LevelMeter read={readLevels} orientation="vertical" className="tl-th__meter" />
    </div>
  )
})

function TrackName({ id, name }: { id: string; name: string }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const input = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)

  useEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    }
  }, [editing])

  const commit = () => {
    setEditing(false)
    if (cancelled.current) return
    const next = draft.trim()
    if (next && next !== name) {
      const s = useEditor.getState()
      s.pushHistory()
      s.updateTrack(id, { name: next })
    }
  }

  if (!editing) {
    return (
      <span
        className="tl-th__name"
        title={`${name} — double-click to rename`}
        onDoubleClick={() => {
          cancelled.current = false
          setDraft(name)
          setEditing(true)
        }}
      >
        {name}
      </span>
    )
  }
  return (
    <input
      ref={input}
      className="tl-th__name-input"
      value={draft}
      maxLength={60}
      aria-label="Track name"
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          cancelled.current = true
          e.currentTarget.blur()
        }
      }}
    />
  )
}
