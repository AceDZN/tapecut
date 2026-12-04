import type { Metadata } from 'next'
import { CtaPanel } from '@/components/site/CtaPanel'
import { DeviceDiagram } from '@/components/site/DeviceDiagram'
import { CheckIcon, MinusIcon } from '@/components/site/Icons'
import { CONTACT_EMAIL } from '@/components/site/links'

export const metadata: Metadata = {
  title: 'About · Tapecut',
  description: 'Why Tapecut exists, what it deliberately leaves out, and how it treats your files.',
}

const DOES = [
  'Opens audio and video files you already have',
  'Cuts the part you want out of a waveform',
  'Arranges pieces on tracks with a volume each',
  'Exports a WAV or MP3',
]

const DOES_NOT = ['An effects rack or plugins', 'Recording from a microphone', 'A cloud library of your files']

export default function AboutPage() {
  return (
    <>
      <section className="st-page-hero" aria-labelledby="about-title">
        <div className="st-container st-readable">
          <p className="st-eyebrow">About</p>
          <h1 id="about-title" className="st-h1">A small editor for one job</h1>
          <p className="st-page-hero__lead">
            Tapecut cuts a piece of sound out of a file and puts it where you need it. That is most of what it does,
            and it is meant to stay that way.
          </p>
        </div>
      </section>

      <div className="st-container st-readable st-about">
        <section aria-labelledby="why-title">
          <h2 id="why-title" className="st-h2 st-about__h2">Why it exists</h2>
          <p>
            Getting one sample out of a file shouldn’t take a full audio workstation. Those tools are built for
            recording and mixing whole productions, so even a small job means a large install, a new project, and a
            screen full of controls you won’t touch.
          </p>
          <p>
            Tapecut does only the part in between: open the file, select the bit you want, line it up with other
            pieces, and export. It opens in a browser tab, with nothing to install and nothing to set up.
          </p>
        </section>

        <section aria-labelledby="not-title">
          <h2 id="not-title" className="st-h2 st-about__h2">What it is not</h2>
          <p>
            Keeping it small is a choice. Leaving things out is what keeps the editor quick to learn and quick to
            use.
          </p>
          <div className="st-scope">
            <div className="st-scope__col">
              <h3 className="st-scope__title">What it does</h3>
              <ul className="st-scope__list st-scope__list--yes">
                {DOES.map((d) => (
                  <li key={d}>
                    <CheckIcon size={16} />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="st-scope__col">
              <h3 className="st-scope__title">What it leaves out</h3>
              <ul className="st-scope__list st-scope__list--no">
                {DOES_NOT.map((d) => (
                  <li key={d}>
                    <MinusIcon size={16} />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <p>
            If you need effects chains, multitrack recording or mastering, a full audio workstation is the right
            tool. Tapecut is for the quick job before or beside it.
          </p>
        </section>

        <section aria-labelledby="files-title">
          <h2 id="files-title" className="st-h2 st-about__h2">How it treats your files</h2>
          <p>
            Everything happens on your device. When you open a file, your browser decodes it with its own built-in
            audio decoders, and the sound is held in your computer’s memory while you work. Playback, editing and
            export all run inside the page; MP3 encoding runs in a background worker in the same tab.
          </p>
          <DeviceDiagram />
          <p>
            So that you can pick up where you left off, the project and its files are saved in your browser’s storage
            on this device. Nothing is uploaded, and we never receive a copy. That also means we can’t restore a
            project for you if the browser clears its storage, so export anything you want to keep.
          </p>
        </section>

        <section aria-labelledby="who-title">
          <h2 id="who-title" className="st-h2 st-about__h2">Who makes it</h2>
          <p>
            Tapecut is an independent project. Questions, bug reports and suggestions are welcome at{' '}
            <a className="st-textlink" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </section>
      </div>

      <CtaPanel
        id="about-cta"
        title="Have a file to cut?"
        body="Free, no account needed, and your files stay on your device."
      />
    </>
  )
}
