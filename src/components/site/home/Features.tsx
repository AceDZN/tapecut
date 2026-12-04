import type { CSSProperties, ReactNode } from 'react'
import { TRACK_COLORS } from '@/types'
import { DownloadIcon, FilmIcon, KeyboardIcon, ScissorsIcon, TracksIcon, UndoIcon } from '../Icons'

const SHORTCUTS: Array<{ keys: string[]; action: string }> = [
  { keys: ['Space'], action: 'Play / pause' },
  { keys: ['A'], action: 'Add selection to timeline' },
  { keys: ['S'], action: 'Split at the playhead' },
  { keys: ['⌘', 'Z'], action: 'Undo' },
  { keys: ['⌘', 'E'], action: 'Export' },
]

const FEATURES: Array<{ title: string; icon: ReactNode; color: string; body: ReactNode }> = [
  {
    title: 'Audio from video files',
    icon: <FilmIcon />,
    color: TRACK_COLORS[2],
    body: 'Open MP4, MOV or WebM files and work with their sound. The audio track is extracted when you import.',
  },
  {
    title: 'Multitrack, a volume per track',
    icon: <TracksIcon />,
    color: TRACK_COLORS[0],
    body: 'A voice line on one track, music on another. Each track has its own volume, mute and solo, plus a master volume.',
  },
  {
    title: 'Trim, split and fade',
    icon: <ScissorsIcon />,
    color: TRACK_COLORS[1],
    body: "Drag a clip's edges to trim it, split it at the playhead, and drag its top corners to fade in or out.",
  },
  {
    title: 'WAV and MP3 export',
    icon: <DownloadIcon />,
    color: TRACK_COLORS[3],
    body: '16-bit WAV, or MP3 from 128 to 320 kbps. Export the whole project or only the loop region.',
  },
  {
    title: 'Undo and auto-save',
    icon: <UndoIcon />,
    color: TRACK_COLORS[4],
    body: 'Every edit can be undone. Your project is saved in this browser and is waiting when you come back.',
  },
  {
    title: 'Keyboard shortcuts',
    icon: <KeyboardIcon />,
    color: TRACK_COLORS[5],
    body: (
      <>
        <dl className="st-shortcuts">
          {SHORTCUTS.map(({ keys, action }) => (
            <div key={action} className="st-shortcuts__row">
              <dt>
                {keys.map((k) => (
                  <kbd key={k} className="kbd">{k}</kbd>
                ))}
              </dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>
        <span className="st-feature__aside">⌘ is Ctrl on Windows and Linux.</span>
      </>
    ),
  },
]

export function Features() {
  return (
    <section id="features" className="st-section st-section--tight-top st-anchor-target" aria-labelledby="features-title">
      <div className="st-container">
        <header className="st-section__head">
          <p className="st-eyebrow">Features</p>
          <h2 id="features-title" className="st-h2">Everything a quick edit needs, nothing it doesn’t</h2>
        </header>
        <ul className="st-features">
          {FEATURES.map((f) => (
            <li key={f.title} className="st-feature" style={{ '--c': f.color } as CSSProperties}>
              <span className="st-feature__icon">{f.icon}</span>
              <h3 className="st-h3">{f.title}</h3>
              {typeof f.body === 'string' ? <p className="st-feature__body">{f.body}</p> : f.body}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
