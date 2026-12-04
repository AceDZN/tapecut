import { TRACK_COLORS } from '@/types'
import { LogoMark } from './SiteLogo'
import { CloseIcon } from './Icons'

/** Decorative: a file goes in, a file comes out, and all of it stays inside "your device". */
export function DeviceDiagram() {
  return (
    <div className="st-device" aria-hidden="true">
      <div className="st-device__frame">
        <span className="st-device__label">Your device</span>
        <div className="st-device__flow">
          <span className="st-device__node">
            <span className="st-device__chip" style={{ background: TRACK_COLORS[2] }} />
            clip.mov
          </span>
          <span className="st-device__link" />
          <span className="st-device__node st-device__node--app">
            <LogoMark size={18} />
            Tapecut
          </span>
          <span className="st-device__link" />
          <span className="st-device__node">
            <span className="st-device__chip" style={{ background: 'var(--accent)' }} />
            line.wav
          </span>
        </div>
        <div className="st-device__steps">
          <span>Decode</span>
          <span>Edit</span>
          <span>Export</span>
        </div>
      </div>
      <div className="st-device__outside">
        <span className="st-device__blocked">
          <CloseIcon size={14} />
        </span>
        Upload to a server
      </div>
    </div>
  )
}
