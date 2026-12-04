import type { CSSProperties } from 'react'
import { TRACK_COLORS } from '@/types'
import { Wave } from '../Wave'
import { hit, music, speech, waveform } from '../waveform'

type Lane = { color: string; clips: Array<{ left: number; width: number; values: number[] }> }

const CASES: Array<{ title: string; body: string; lanes: Lane[] }> = [
  {
    title: 'A voice line over music',
    body: 'Take a line of dialogue from a video and lay it over a music bed, each at the right volume.',
    lanes: [
      { color: TRACK_COLORS[0], clips: [{ left: 22, width: 46, values: waveform(26, 101, speech([[0.04, 0.5], [0.56, 0.96]])) }] },
      { color: TRACK_COLORS[1], clips: [{ left: 0, width: 100, values: waveform(56, 102, music(0.12, 0.15, 14)) }] },
    ],
  },
  {
    title: 'A sound effect from a clip',
    body: 'Pull one sound, a door or a laugh or a crowd, out of a longer recording and export it on its own.',
    lanes: [
      { color: TRACK_COLORS[2], clips: [{ left: 34, width: 22, values: waveform(13, 103, hit) }] },
    ],
  },
  {
    title: 'A ringtone or alert',
    body: 'Cut the part of a song you like, fade both ends so it starts and stops cleanly, and export an MP3.',
    lanes: [
      { color: TRACK_COLORS[3], clips: [{ left: 8, width: 64, values: waveform(36, 104, music(0.18, 0.22, 8)) }] },
    ],
  },
  {
    title: 'A podcast intro',
    body: 'Put a spoken intro on top of a short piece of music, set the levels, and export it for your episode.',
    lanes: [
      { color: TRACK_COLORS[5], clips: [{ left: 14, width: 58, values: waveform(32, 105, speech([[0.03, 0.4], [0.47, 0.97]])) }] },
      { color: TRACK_COLORS[4], clips: [{ left: 0, width: 88, values: waveform(48, 106, music(0.1, 0.3, 10)) }] },
    ],
  },
]

export function UseCases() {
  return (
    <section className="st-section" aria-labelledby="uses-title">
      <div className="st-container">
        <header className="st-section__head">
          <p className="st-eyebrow">Use cases</p>
          <h2 id="uses-title" className="st-h2">Made for small audio jobs</h2>
          <p className="st-section__lead">
            When you need one clean piece of sound and a full audio workstation would be overkill.
          </p>
        </header>
        <ul className="st-uses">
          {CASES.map((c) => (
            <li key={c.title} className="st-use">
              <div className="st-use__lanes" aria-hidden="true">
                {c.lanes.map((lane, i) => (
                  <div key={i} className="st-use__lane" style={{ '--c': lane.color } as CSSProperties}>
                    {lane.clips.map((clip) => (
                      <span key={clip.left} className="st-use__clip" style={{ left: `${clip.left}%`, width: `${clip.width}%` }}>
                        <Wave values={clip.values} />
                      </span>
                    ))}
                  </div>
                ))}
              </div>
              <h3 className="st-h3">{c.title}</h3>
              <p className="st-use__body">{c.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
