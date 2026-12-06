import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/site/legal/LegalPage'
import { CONTACT_EMAIL } from '@/components/site/links'

export const metadata: Metadata = {
  title: 'TapeCut Privacy Policy',
  description: 'How AceDZN handles media, projects, exports and support requests in TapeCut for Android and on the web.',
}

const SECTIONS: LegalSection[] = [
  {
    id: 'android',
    title: 'TapeCut for Android',
    body: (
      <>
        <p>
          AceDZN publishes TapeCut on Google Play. You can use the Android editor without an account.
          You choose the audio, video or project files to import. TapeCut stores copies, waveform previews,
          edits, track settings and rendered exports in its private storage on your device. It processes
          playback and exports there, including when you use the bundled demo offline.
        </p>
        <p>
          The Android app does not transmit your media, projects or usage activity to AceDZN. It does not
          collect advertising identifiers, display ads, sell personal data or send automatic analytics or
          crash reports to us. Google Play handles store downloads and test enrollment under{' '}
          <a href="https://policies.google.com/privacy">Google’s privacy policy</a>.
        </p>
        <p>
          When you choose Save or Share, Android lets you choose the destination. That destination receives
          the file you select. A cloud storage provider or messaging app may upload it under its own policy.
          In Settings you can also preview and choose to share a diagnostic report containing technical
          information such as platform, export settings and playback status. The report excludes your media
          and project names.
        </p>
      </>
    ),
  },
  {
    id: 'android-storage',
    title: 'Keeping and deleting Android files',
    body: (
      <p>
        Your projects stay on your device until you remove them. Deleted projects can be restored from Trash
        for seven days. To remove all of TapeCut’s private data, clear its storage in Android settings or
        uninstall the app. TapeCut disables Android backup of its private app data. Files you originally
        imported and copies you saved or shared outside TapeCut are managed separately. Delete those from
        the folder or service where you put them.
      </p>
    ),
  },
  {
    id: 'browser-storage',
    title: 'The web editor',
    body: (
      <p>
        The web editor processes media in your browser and stores projects and imported files on your
        device using IndexedDB. AceDZN does not receive files you import from your device. Clearing TapeCut’s site data removes
        the browser’s copies. Downloads you saved elsewhere remain in their destination folder.
        If you choose Import from link, the website sends the URL you enter to AceDZN’s download
        service, which retrieves the linked media and delivers it to the browser.
      </p>
    ),
  },
  {
    id: 'account-data',
    title: 'Optional sign-in on the website',
    body: (
      <p>
        You can use the editor without signing in. If you use web sign-in, Clerk processes your email
        address, the basic profile information your sign-in method provides, and the session cookies
        needed to keep you signed in. We use this information to provide your account. You can request
        correction or deletion by contacting us. See <a href="https://clerk.com/legal/privacy">Clerk’s privacy policy</a>.
      </p>
    ),
  },
  {
    id: 'website-delivery',
    title: 'Website delivery',
    body: (
      <p>
        Vercel hosts this website. A request to load a page sends technical information such as the IP
        address and browser type to the host so it can deliver the page, maintain security and troubleshoot
        problems. This includes visits to this policy. Website requests do not contain the contents of
        your audio projects. See <a href="https://vercel.com/legal/privacy-policy">Vercel’s privacy policy</a>.
      </p>
    ),
  },
  {
    id: 'contact',
    title: 'Support and privacy requests',
    body: (
      <p>
        Contact AceDZN at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> to ask a privacy
        question or request deletion of information you have sent us. When you email us, we receive your
        address, message and any attachments you choose to include. We use them to respond and keep
        correspondence as needed to resolve the request or meet legal obligations. We cannot retrieve
        projects stored only on your device. Changes to this policy will appear here with an updated date.
      </p>
    ),
  },
]

export default function PrivacyPage() {
  return (
    <LegalPage
      title="TapeCut Privacy Policy"
      updated="December 6, 2026"
      updatedIso="2026-12-06"
      summary={[
        'AceDZN’s Android app edits your media on your device and works offline without an account.',
        'You choose which exported files or diagnostic reports to share and where to send them.',
        'Optional accounts and sign-in cookies apply to the website.',
      ]}
      sections={SECTIONS}
    />
  )
}
