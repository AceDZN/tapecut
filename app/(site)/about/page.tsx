import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight, Laptop, Users } from 'lucide-react'
import { InteractiveDemo } from '@/components/site/InteractiveDemo'
import { CONTACT_EMAIL } from '@/components/site/links'

export const metadata: Metadata = {
  title: 'About · Tapecut',
  description: 'Good sound. Less software. A small, local audio editor made by Ace DZN.',
}

export default function AboutPage() {
  return (
    <section className="st-about-page" aria-labelledby="about-title">
      <div className="st-container st-about-layout">
        <div className="st-about-story">
          <p className="st-about-label">About Tapecut</p>
          <h1 id="about-title">
            Good sound.
            <br />
            <span>Less software.</span>
          </h1>
          <p>
            Sometimes you just need one good line from a video, a few seconds of music, or a quick intro for
            your podcast.
          </p>
          <p>
            Tapecut started with that small job in mind. Open a file, pick the part you want, and put it next
            to whatever comes after.
          </p>
          <p>Tapecut focuses on cutting, arranging, and exporting.</p>
          <Link href="/app" className="btn btn--primary btn--lg">
            Open the editor
            <ArrowRight size={25} />
          </Link>
        </div>
        <div className="st-about-product">
          <InteractiveDemo variant="about" />
          <div className="st-about-promises">
            <div className="st-about-promise">
              <Laptop />
              <h2>Local by design</h2>
              <p>Decoding, editing, and export happen on your device.</p>
            </div>
            <div className="st-about-promise">
              <Users />
              <h2>Made by Ace DZN</h2>
              <a href={`mailto:${CONTACT_EMAIL}`}>
                Get in touch <ArrowUpRight size={20} />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
