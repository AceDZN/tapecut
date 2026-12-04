import Link from 'next/link'
import { Layers3, Scissors, Upload } from 'lucide-react'

const STEPS = [
  { title: 'Import a file', body: 'Drop in audio or video.', Icon: Upload },
  { title: 'Pick your sample', body: 'Select a range from the waveform.', Icon: Scissors },
  { title: 'Arrange and export', body: 'Build your mix and export audio.', Icon: Layers3 },
]

export function HowItWorks() {
  return (
    <section id="how" className="st-workflow st-anchor-target" aria-labelledby="how-title">
      <div className="st-container">
        <div className="st-workflow__inner">
          <h2 id="how-title">How it works</h2>
          <ol>
            {STEPS.map(({ title, body, Icon }) => (
              <li key={title}>
                <Link href="/app">
                  <span className="st-workflow__icon">
                    <Icon strokeWidth={1.7} size={31} />
                  </span>
                  <span>
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
