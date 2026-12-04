import { GripVertical, Mic, Music2, Play, AudioLines, ArrowDown } from 'lucide-react'
import { Wave } from '@/components/site/Wave'
import { music, speech, waveform } from '@/components/site/waveform'

const SOURCE = waveform(
  480,
  37,
  speech([
    [0, 0.2],
    [0.22, 0.39],
    [0.4, 0.7],
    [0.72, 0.91],
    [0.92, 1],
  ]),
)
const VOICE = waveform(
  220,
  19,
  speech([
    [0, 0.42],
    [0.47, 1],
  ]),
)
const MUSIC = waveform(360, 3, music(0.04, 0.05, 16))
const SFX = waveform(80, 7, speech([[0.05, 0.95]]))

/** A code-drawn illustration of the same sample-to-timeline gesture as the editor. */
export function AuthArtwork() {
  return (
    <div className="auth-art" aria-label="A waveform sample arranged on a three-track timeline" role="img">
      <div className="auth-art__transport">
        <Play size={16} fill="currentColor" />
        <span>00:01:12.340</span>
        <span className="auth-art__export">Export</span>
      </div>
      <div className="auth-art__ruler">
        <span>00:00.000</span>
        <span>00:05.000</span>
        <span>00:10.000</span>
        <span>00:15.000</span>
        <span>00:20.000</span>
      </div>
      <div className="auth-art__source">
        <Wave values={SOURCE} />
        <div className="auth-art__selection">
          <div className="auth-art__selected-wave">
            <Wave values={SOURCE} />
          </div>
          <i />
          <i />
        </div>
      </div>
      <div className="auth-art__gesture">
        <GripVertical size={20} />
        <span>Drag to timeline</span>
        <ArrowDown size={19} />
      </div>
      <div className="auth-art__timeline">
        <div className="auth-art__lane auth-art__lane--voice">
          <span>
            <Mic size={19} />
            <b>Voice</b>
          </span>
          <div>
            <div className="auth-art__clip">
              <Wave values={VOICE} />
            </div>
            <div className="auth-art__clip auth-art__clip--selection">
              <Wave values={SFX} />
            </div>
            <div className="auth-art__clip">
              <Wave values={VOICE} />
            </div>
          </div>
        </div>
        <div className="auth-art__lane auth-art__lane--music">
          <span>
            <Music2 size={19} />
            <b>Music</b>
          </span>
          <div>
            <div className="auth-art__clip">
              <Wave values={MUSIC} />
            </div>
          </div>
        </div>
        <div className="auth-art__lane auth-art__lane--sfx">
          <span>
            <AudioLines size={19} />
            <b>SFX</b>
          </span>
          <div>
            {[0, 1, 2].map((n) => (
              <div className="auth-art__clip" key={n}>
                <Wave values={SFX} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="auth-art__headline">
        Keep the
        <br />
        good part.
      </p>
    </div>
  )
}
