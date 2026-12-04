import { Fragment } from 'react'
import { Modal } from './Modal'
import { useShell } from './shellStore'
import { MOD, SHIFT } from './platform'

/** A shortcut: one or more alternative combos, each a list of keys. */
type Row = { combos: string[][]; label: string }

const r = (label: string, ...combos: string[][]): Row => ({ label, combos })

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: 'Playback',
    rows: [
      r('Play / pause', ['Space']),
      r('Go to start', ['↵']),
      r('Preview sampler selection', [SHIFT, 'Space']),
    ],
  },
  {
    title: 'Editing',
    rows: [
      r('Split at playhead', ['S']),
      r('Delete selected clips', ['⌫']),
      r('Duplicate', [MOD, 'D']),
      r('Undo', [MOD, 'Z']),
      r('Redo', [SHIFT, MOD, 'Z']),
      r('Select all', [MOD, 'A']),
      r('Nudge clips / move playhead', ['←'], ['→']),
      r('…bigger steps', [SHIFT, '←'], [SHIFT, '→']),
      r('Add sampler selection to timeline', ['A']),
      r('Mute selected track', ['M']),
    ],
  },
  {
    title: 'View',
    rows: [
      r('Zoom in / out', ['+'], ['−']),
      r('Zoom to fit', [SHIFT, 'Z']),
      r('Zoom at cursor', [MOD, 'Scroll']),
      r('Toggle loop', ['L']),
      r('Toggle snap', ['N']),
    ],
  },
  {
    title: 'File',
    rows: [
      r('Import files', [MOD, 'O']),
      r('Import from link', [SHIFT, MOD, 'L']),
      r('…or paste a link', [MOD, 'V']),
      r('Export', [MOD, 'E']),
      r('Keyboard shortcuts', ['?']),
    ],
  },
]

const MOUSE_TIPS: [string, string][] = [
  ['Drag clip edges', 'Trim'],
  ['Drag a clip’s top corners', 'Fade in / out'],
  ['Double-click a clip', 'Reveal it in the sampler'],
  ['Shift-drag the ruler', 'Set a loop region'],
  ['Drag on the sampler waveform', 'Select a range to cut'],
]

function Combo({ keys }: { keys: string[] }) {
  return (
    <span className="sh-keys__combo">
      {keys.map((k, i) => (
        <kbd key={i} className="kbd">
          {k}
        </kbd>
      ))}
    </span>
  )
}

export function ShortcutSheet() {
  const open = useShell((s) => s.shortcutsOpen)
  const setOpen = useShell((s) => s.setShortcutsOpen)

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      title="Keyboard shortcuts"
      subtitle="Work faster without leaving the keyboard."
      width={720}
      className="sh-keys"
    >
      <div className="sh-keys__grid">
        {GROUPS.map((g) => (
          <section key={g.title} className="sh-keys__group">
            <h3 className="label sh-keys__title">{g.title}</h3>
            <dl className="sh-keys__list">
              {g.rows.map((row) => (
                <Fragment key={row.label}>
                  <dt className="sh-keys__label">{row.label}</dt>
                  <dd className="sh-keys__value">
                    {row.combos.map((c, i) => (
                      <Fragment key={i}>
                        {i > 0 && <span className="sh-keys__or">/</span>}
                        <Combo keys={c} />
                      </Fragment>
                    ))}
                  </dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
        <section className="sh-keys__group">
          <h3 className="label sh-keys__title">Mouse</h3>
          <dl className="sh-keys__list">
            {MOUSE_TIPS.map(([gesture, effect]) => (
              <Fragment key={gesture}>
                <dt className="sh-keys__label">{effect}</dt>
                <dd className="sh-keys__value sh-keys__gesture">{gesture}</dd>
              </Fragment>
            ))}
          </dl>
        </section>
      </div>
    </Modal>
  )
}
