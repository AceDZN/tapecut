import Link from 'next/link'
import { DeviceDiagram } from '../DeviceDiagram'
import { CheckIcon } from '../Icons'

const POINTS = [
  'Files are decoded by your browser',
  'Editing and playback happen on your computer',
  'Exports are rendered locally and saved as a file',
  'Projects are stored in this browser only',
]

export function PrivacyBand() {
  return (
    <section className="st-band" aria-labelledby="privacy-title">
      <div className="st-container st-band__inner">
        <div className="st-band__copy">
          <p className="st-eyebrow">Private by design</p>
          <h2 id="privacy-title" className="st-h2">Your files never leave your device</h2>
          <p className="st-band__lead">
            Tapecut has no upload step. Audio and video files are opened, edited and exported inside this
            browser tab, so there is no server that receives your recordings.
          </p>
          <ul className="st-checklist">
            {POINTS.map((p) => (
              <li key={p}>
                <CheckIcon size={16} />
                <span>{p}</span>
              </li>
            ))}
          </ul>
          <p className="st-band__more">
            <Link href="/privacy" className="st-textlink">Read the privacy policy</Link>
          </p>
        </div>
        <div className="st-band__visual">
          <DeviceDiagram />
        </div>
      </div>
    </section>
  )
}
