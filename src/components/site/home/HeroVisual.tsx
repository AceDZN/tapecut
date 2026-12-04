import type { CSSProperties } from 'react'
import { TRACK_COLORS } from '@/types'
import { LogoMark } from '../SiteLogo'
import { Wave } from '../Wave'
import { music, speech, waveform } from '../waveform'

/*
 * A stylised, static picture of the editor. Purely decorative (aria-hidden,
 * no pointer events, nothing that looks pressable) so it can't be mistaken
 * for the real thing.
 */

const SAMPLER = waveform(
  180,
  11,
  speech([
    [0.015, 0.13],
    [0.17, 0.3],
    [0.345, 0.6],
    [0.645, 0.79],
    [0.83, 0.975],
  ]),
)
// Selection in percent of the sampler width; matches the third phrase above.
const SEL_START = 33
const SEL_WIDTH = 28.5

type MockClip = { left: number; width: number; label: string; values: number[]; fadeIn?: number; fadeOut?: number }
type MockTrack = { name: string; color: string; volume: number; clips: MockClip[] }

const TRACKS: MockTrack[] = [
  {
    name: 'Voice',
    color: TRACK_COLORS[0],
    volume: 0.82,
    clips: [
      { left: 12, width: 27, label: 'interview', values: waveform(48, 23, speech([[0.03, 0.46], [0.52, 0.96]])) },
      { left: 55, width: 21, label: 'interview', values: waveform(38, 31, speech([[0.04, 0.95]])) },
    ],
  },
  {
    name: 'Music',
    color: TRACK_COLORS[1],
    volume: 0.5,
    clips: [
      {
        left: 0,
        width: 93,
        label: 'music-bed.mp3',
        values: waveform(150, 5, music(0.09, 0.12, 26)),
        fadeIn: 9,
        fadeOut: 12,
      },
    ],
  },
]

const RULER_LABELS = ['0:00', '0:05', '0:10', '0:15']

export function HeroVisual() {
  return (
    <div className="st-mock" aria-hidden="true">
      <div className="st-mock__bar">
        <LogoMark size={16} />
        <span className="st-mock__project">Voice over music</span>
        <span className="st-mock__status">Saved in this browser</span>
      </div>

      <div className="st-mock__sampler">
        <div className="st-mock__head">
          <span className="st-mock__label">Sampler</span>
          <span className="st-mock__file">interview.mp4</span>
          <span className="st-mock__range">0:03.8 – 0:07.1</span>
        </div>
        <div className="st-mock__wave">
          <Wave values={SAMPLER} className="st-mock__wave-base" />
          <div className="st-mock__sel" style={{ left: `${SEL_START}%`, width: `${SEL_WIDTH}%` }}>
            {/* Same waveform, offset so its bars line up exactly with the base layer. */}
            <Wave
              values={SAMPLER}
              className="st-mock__wave-hi"
              style={{ left: `${(-SEL_START * 100) / SEL_WIDTH}%`, width: `${10000 / SEL_WIDTH}%` }}
            />
          </div>
        </div>
      </div>

      <div className="st-mock__timeline">
        <div className="st-mock__row st-mock__row--ruler">
          <div className="st-mock__th" />
          <div className="st-mock__ruler">
            {RULER_LABELS.map((label, i) => (
              <span key={label} style={{ left: `${(i * 100) / RULER_LABELS.length}%` }}>
                {label}
              </span>
            ))}
          </div>
        </div>
        {TRACKS.map((track) => (
          <div key={track.name} className="st-mock__row" style={{ '--c': track.color } as CSSProperties}>
            <div className="st-mock__th">
              <span className="st-mock__dot" />
              <span className="st-mock__name">{track.name}</span>
              <span className="st-mock__meter">
                <span style={{ width: `${track.volume * 100}%` }} />
              </span>
            </div>
            <div className="st-mock__lane">
              {track.clips.map((clip) => (
                <div key={clip.left} className="st-mock__clip" style={{ left: `${clip.left}%`, width: `${clip.width}%` }}>
                  <span className="st-mock__clip-label">{clip.label}</span>
                  <Wave values={clip.values} className="st-mock__clip-wave" />
                  {clip.fadeIn ? <span className="st-mock__fade st-mock__fade--in" style={{ width: `${clip.fadeIn}%` }} /> : null}
                  {clip.fadeOut ? <span className="st-mock__fade st-mock__fade--out" style={{ width: `${clip.fadeOut}%` }} /> : null}
                </div>
              ))}
            </div>
          </div>
        ))}
        <div className="st-mock__playarea">
          <div className="st-mock__runner">
            <span className="st-mock__playhead" />
          </div>
        </div>
      </div>
    </div>
  )
}
