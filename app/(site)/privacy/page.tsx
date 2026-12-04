import type { Metadata } from 'next'
import { LegalPage, type LegalSection } from '@/components/site/legal/LegalPage'
import { CONTACT_EMAIL } from '@/components/site/links'

export const metadata: Metadata = {
  title: 'Privacy Policy · Tapecut',
  description: 'How Tapecut handles your data: your audio and video files never leave your device.',
}

const SECTIONS: LegalSection[] = [
  {
    id: 'not-collected',
    title: 'What we don’t collect',
    body: (
      <>
        <p>
          Tapecut is built so that your media never reaches us. The audio and video files you open, the samples you
          cut, your projects and your exports are processed entirely inside your browser, on your device.
        </p>
        <ul>
          <li>Your files are not uploaded to [Company name] or to anyone else.</li>
          <li>We can’t see, listen to or access your files or projects.</li>
          <li>
            Your project and the files it uses are stored only in your browser’s own storage on this device (see{' '}
            <a href="#browser-storage">Browser storage</a>).
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'account-data',
    title: 'Account data, if you sign in',
    body: (
      <>
        <p>
          You don’t need an account to use the editor. If you choose to sign in, we receive your email address and
          basic profile information, such as your name and profile picture if your sign-in method provides them.
        </p>
        <p>
          Sign-in is handled by Clerk, our authentication provider, which processes this information on our behalf
          and sets the cookies needed to keep you signed in. Clerk’s handling of your data is described in its own
          privacy policy.
        </p>
        <p>
          We use account data only to provide your account. We don’t sell it, and we don’t use it for advertising.
        </p>
      </>
    ),
  },
  {
    id: 'no-trackers',
    title: 'No advertising trackers',
    body: (
      <p>
        Tapecut has no advertising, and we don’t use advertising or cross-site tracking cookies. Like any website,
        the servers that deliver Tapecut’s pages may keep standard technical logs, such as IP address and browser
        type, for security and to keep the service running. [Describe hosting provider and log retention.]
      </p>
    ),
  },
  {
    id: 'browser-storage',
    title: 'Browser storage',
    body: (
      <>
        <p>
          To restore your work when you come back, the editor saves your project and the files it uses in your
          browser’s local storage (IndexedDB). This data stays on your device and is not sent to us.
        </p>
        <p>
          Your browser may clear this storage, for example when space runs low or when you clear site data. Export
          anything you want to keep.
        </p>
      </>
    ),
  },
  {
    id: 'your-choices',
    title: 'Your choices',
    body: (
      <ul>
        <li>
          <strong>Clear your project.</strong> Choose New project in the editor, which removes the timeline and every
          imported file from this browser, or clear this site’s data in your browser settings.
        </li>
        <li>
          <strong>Delete your account.</strong> If you signed in, you can delete your account from the account menu,
          or ask us to delete it by email. This removes your account data.
        </li>
        <li>
          <strong>Ask us.</strong> You can ask what account data we hold about you, or ask us to correct it.
          Depending on where you live, you may have further rights under [applicable law].
        </li>
      </ul>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to this policy',
    body: (
      <p>
        If we change how Tapecut handles data, we’ll update this page and the “Last updated” date at the top. For
        significant changes we’ll give notice on the website before they take effect.
      </p>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    body: (
      <p>
        Questions about privacy? Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        <br />
        [Company name], [Postal address], [Jurisdiction]
      </p>
    ),
  },
]

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      updated="December 4, 2026"
      updatedIso="2026-12-04"
      summary={[
        'Your audio and video files never leave your device. We never receive them.',
        'Projects are stored only in your browser, on this device.',
        'If you sign in, we receive your email and basic profile through Clerk, our sign-in provider.',
        'No ads and no advertising trackers.',
      ]}
      sections={SECTIONS}
    />
  )
}
