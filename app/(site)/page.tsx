import type { Metadata } from 'next'
import { Hero } from '@/components/site/home/Hero'
import { HowItWorks } from '@/components/site/home/HowItWorks'
import { Features } from '@/components/site/home/Features'
import { PrivacyBand } from '@/components/site/home/PrivacyBand'
import { UseCases } from '@/components/site/home/UseCases'
import { Formats } from '@/components/site/home/Formats'
import { Faq } from '@/components/site/home/Faq'
import { CtaPanel } from '@/components/site/CtaPanel'

export const metadata: Metadata = {
  title: 'Tapecut — cut samples from any audio or video file',
  description:
    'A free browser audio editor that cuts samples out of audio and video files, arranges them on a multitrack timeline and exports WAV or MP3, without uploading anything.',
}

export default function HomePage() {
  return (
    <>
      <Hero />
      <HowItWorks />
      <Features />
      <PrivacyBand />
      <UseCases />
      <Formats />
      <Faq />
      <CtaPanel
        id="cta-title"
        title="Bring a file. Leave with the part you need."
        body="No install and no account. The editor opens right here in your browser."
      />
    </>
  )
}
