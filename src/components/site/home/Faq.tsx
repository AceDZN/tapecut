import type { ReactNode } from 'react'
import { CONTACT_EMAIL } from '../links'
import { PlusIcon } from '../Icons'

const QUESTIONS: Array<{ q: string; a: ReactNode }> = [
  {
    q: 'Is it free?',
    a: 'Yes. The editor is free to use, and every feature is available without paying or signing up.',
  },
  {
    q: 'Do you upload my files?',
    a: 'No. Your files are decoded, edited and exported on your own device, inside the browser. They are never sent to a server.',
  },
  {
    q: 'Which browsers work?',
    a: 'Current desktop versions of Chrome, Edge and other Chromium-based browsers work best. Firefox and Safari work too, but they can’t read the audio from some video formats. Converting such a file to MP4 or MP3 first usually solves it.',
  },
  {
    q: 'How long can a file be?',
    a: 'Files are decoded into memory, so length is limited by your computer rather than by Tapecut. Around an hour of audio is a comfortable limit; much longer files may fail to open.',
  },
  {
    q: 'Do I need an account?',
    a: 'No. The editor works without one. Signing in is optional.',
  },
  {
    q: 'Can I use it on my phone?',
    a: 'The editor is built for a desktop or laptop with a mouse or trackpad. This website works on any device, but for editing, use a computer.',
  },
  {
    q: 'Where is my project saved?',
    a: 'In this browser, on this device. It is restored when you come back, but browsers can clear stored data, so export anything you want to keep.',
  },
]

export function Faq() {
  return (
    <section className="st-section" aria-labelledby="faq-title">
      <div className="st-container st-faq">
        <header className="st-faq__head">
          <p className="st-eyebrow">FAQ</p>
          <h2 id="faq-title" className="st-h2">Questions, answered</h2>
          <p className="st-faq__contact">
            Something else? Write to <a className="st-textlink" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </header>
        <div className="st-faq__list">
          {QUESTIONS.map(({ q, a }) => (
            <details key={q} className="st-faq__item">
              <summary className="st-faq__q">
                <h3 className="st-faq__qtext">{q}</h3>
                <span className="st-faq__icon">
                  <PlusIcon size={16} />
                </span>
              </summary>
              <div className="st-faq__a">
                <p>{a}</p>
              </div>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
