import { TRACK_COLORS } from '@/types'
import { barsPath, music, speech, waveform } from '../waveform'

/* Three small step illustrations, drawn on a 240 x 120 grid. */

const IMPORT_BARS = waveform(30, 41, speech([[0.02, 0.45], [0.55, 0.98]]))
const SELECT_BARS = waveform(56, 17, speech([[0.02, 0.3], [0.36, 0.64], [0.7, 0.98]]))
const SELECT_FROM = 20
const SELECT_TO = 36

function ImportArt() {
  return (
    <svg viewBox="0 0 240 120" className="st-art" aria-hidden="true" focusable="false">
      <g className="st-art__file">
        <path d="M28 20h34l14 14v66a4 4 0 0 1-4 4H28a4 4 0 0 1-4-4V24a4 4 0 0 1 4-4z" />
        <path d="M62 20v10a4 4 0 0 0 4 4h10" className="st-art__fold" />
      </g>
      <text x="50" y="74" textAnchor="middle" className="st-art__text">MP4</text>
      <path d="M92 62h26m-7-7 7 7-7 7" className="st-art__arrow" />
      <path d={barsPath(IMPORT_BARS, { x: 132, cy: 62, height: 64, step: 3, width: 1.8 })} className="st-art__bars" />
    </svg>
  )
}

function SelectArt() {
  const step = 3.6
  const x0 = 20
  const geo = { cy: 60, height: 70, step, width: 2 }
  const selX = x0 + SELECT_FROM * step - 1.4
  const selW = (SELECT_TO - SELECT_FROM) * step
  return (
    <svg viewBox="0 0 240 120" className="st-art" aria-hidden="true" focusable="false">
      <rect x={selX} y="18" width={selW} height="84" rx="3" className="st-art__sel" />
      <path
        d={
          barsPath(SELECT_BARS.slice(0, SELECT_FROM), { ...geo, x: x0 }) +
          barsPath(SELECT_BARS.slice(SELECT_TO), { ...geo, x: x0 + SELECT_TO * step })
        }
        className="st-art__bars"
      />
      <path
        d={barsPath(SELECT_BARS.slice(SELECT_FROM, SELECT_TO), { ...geo, x: x0 + SELECT_FROM * step })}
        className="st-art__bars st-art__bars--accent"
      />
      <path d={`M${selX} 14v92M${selX + selW} 14v92`} className="st-art__edge" />
    </svg>
  )
}

const VOICE_BARS = waveform(20, 3, speech([[0.03, 0.97]]))
const MUSIC_BARS = waveform(40, 9, music(0.15, 0, 10))

function ArrangeArt() {
  return (
    <svg viewBox="0 0 240 120" className="st-art" aria-hidden="true" focusable="false">
      <path d="M16 53h172M16 89h172" className="st-art__lane" />
      <g style={{ color: TRACK_COLORS[0] }}>
        <rect x="48" y="22" width="70" height="26" rx="4" className="st-art__clip" />
        <path d={barsPath(VOICE_BARS, { x: 54, cy: 35, height: 18, step: 3, width: 1.6 })} className="st-art__clipbars" />
      </g>
      <g style={{ color: TRACK_COLORS[1] }}>
        <rect x="16" y="58" width="150" height="26" rx="4" className="st-art__clip" />
        <path d={barsPath(MUSIC_BARS, { x: 22, cy: 71, height: 18, step: 3.5, width: 1.6 })} className="st-art__clipbars" />
      </g>
      <path d="M82 12v96" className="st-art__playhead" />
      <rect x="182" y="47" width="48" height="26" rx="13" className="st-art__pill" />
      <text x="206" y="64" textAnchor="middle" className="st-art__text st-art__text--pill">WAV</text>
    </svg>
  )
}

const STEPS = [
  {
    title: 'Import a file',
    body: 'Drop in an audio or video file you already have. For video files, Tapecut takes the audio track.',
    Art: ImportArt,
  },
  {
    title: 'Select the part you want',
    body: 'Drag across the waveform to select a range. Play it, loop it, adjust the edges, then add it to the timeline.',
    Art: SelectArt,
  },
  {
    title: 'Arrange and export',
    body: 'Place clips on tracks, trim and fade them, and set a volume for each track. Export the mix as WAV or MP3.',
    Art: ArrangeArt,
  },
]

export function HowItWorks() {
  return (
    <section id="how" className="st-section st-anchor-target" aria-labelledby="how-title">
      <div className="st-container">
        <header className="st-section__head">
          <p className="st-eyebrow">How it works</p>
          <h2 id="how-title" className="st-h2">Three steps, nothing to install</h2>
          <p className="st-section__lead">Open the editor, bring a file, and take the part you need.</p>
        </header>
        <ol className="st-steps">
          {STEPS.map(({ title, body, Art }, i) => (
            <li key={title} className="st-step">
              <div className="st-step__art">
                <Art />
              </div>
              <div className="st-step__copy">
                <p className="st-step__num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</p>
                <h3 className="st-h3">{title}</h3>
                <p className="st-step__body">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
