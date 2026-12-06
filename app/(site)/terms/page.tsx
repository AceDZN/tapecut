import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalPage, type LegalSection } from '@/components/site/legal/LegalPage'
import { CONTACT_EMAIL } from '@/components/site/links'

export const metadata: Metadata = {
  title: 'Terms of Use · Tapecut',
  description: 'The terms for using Tapecut, a free audio editor that runs in your browser.',
}

const SECTIONS: LegalSection[] = [
  {
    id: 'acceptance',
    title: 'Acceptance of these terms',
    body: (
      <>
        <p>
          These terms apply to your use of the Tapecut website and editor (together, “Tapecut”), provided by
          [Company name] (“we”, “us”). By using Tapecut you agree to these terms. If you don’t agree, please
          don’t use it.
        </p>
      </>
    ),
  },
  {
    id: 'service',
    title: 'The service as provided',
    body: (
      <>
        <p>
          Tapecut is a free audio editor that runs in your web browser. It lets you open audio and video files,
          cut parts out of them, arrange them on a timeline and export the result as an audio file. The editing
          itself happens on your device.
        </p>
        <p>
          We may change, add or remove features, or stop offering Tapecut, at any time. Because Tapecut is free,
          we don’t promise that it will always be available or work with every file or browser.
        </p>
      </>
    ),
  },
  {
    id: 'your-content',
    title: 'Your content',
    body: (
      <>
        <p>
          You keep all rights to the files you open in Tapecut and to everything you make with it. We don’t claim
          any ownership of your content and we don’t receive a copy of it: files are processed in your browser and
          stay on your device.
        </p>
        <p>
          You are responsible for having the right to use the material you edit. Many recordings, films and songs
          are protected by copyright or other rights. Make sure you own the material, have permission from the
          rights holder, or are otherwise allowed by law to use it in the way you intend.
        </p>
      </>
    ),
  },
  {
    id: 'acceptable-use',
    title: 'Acceptable use',
    body: (
      <>
        <p>When using Tapecut, you agree not to:</p>
        <ul>
          <li>use it to infringe anyone’s copyright, privacy or other rights;</li>
          <li>use it for anything that is illegal where you are;</li>
          <li>
            interfere with or disrupt the website, for example by overloading it or trying to get around security
            measures;
          </li>
          <li>misrepresent your affiliation with Tapecut or with us.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'accounts',
    title: 'Accounts',
    body: (
      <>
        <p>
          You can use the editor without an account. If you choose to create one, keep your sign-in details secure
          and let us know if you think someone else has accessed your account. Sign-in is handled by a third-party
          provider; see the <Link href="/privacy">Privacy Policy</Link> for what that involves.
        </p>
        <p>
          You can delete your account at any time. We may suspend or close an account that is used in breach of
          these terms.
        </p>
      </>
    ),
  },
  {
    id: 'no-warranty',
    title: 'No warranty',
    body: (
      <>
        <p>
          Tapecut is provided “as is” and “as available”, without warranties of any kind, whether express or
          implied, including fitness for a particular purpose and non-infringement, to the extent the law allows.
        </p>
        <p>
          Projects are saved in your browser’s storage, which your browser or device may clear. We can’t recover
          projects or files for you, because we never have a copy. Export anything you want to keep.
        </p>
      </>
    ),
  },
  {
    id: 'liability',
    title: 'Limitation of liability',
    body: (
      <>
        <p>
          To the extent the law allows, [Company name] is not liable for any indirect, incidental, special or
          consequential damages, or for any loss of data, content, profits or revenue, arising from your use of
          Tapecut or your inability to use it.
        </p>
        <p>
          Where liability can’t be excluded, our total liability is limited to [amount]. Nothing in these terms
          limits liability that cannot be limited under the laws of [Jurisdiction].
        </p>
      </>
    ),
  },
  {
    id: 'changes',
    title: 'Changes to these terms',
    body: (
      <>
        <p>
          We may update these terms from time to time. When we do, we’ll change the “Last updated” date at the top
          of this page, and for significant changes we’ll give notice on the website. If you keep using Tapecut
          after a change, you accept the updated terms.
        </p>
        <p>These terms are governed by the laws of [Jurisdiction].</p>
      </>
    ),
  },
  {
    id: 'contact',
    title: 'Contact',
    body: (
      <p>
        Questions about these terms? Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        <br />
        [Company name], [Postal address]
      </p>
    ),
  },
]

export default function TermsPage() {
  return (
    <LegalPage
      draft
      title="Terms of Use"
      updated="December 4, 2026"
      updatedIso="2026-12-04"
      summary={[
        'Tapecut is free and runs in your browser. Your files stay on your device.',
        'You keep all rights to your files and to what you make with them.',
        'You are responsible for having the right to use the material you edit.',
        'Tapecut is provided as is. Export anything you want to keep.',
      ]}
      sections={SECTIONS}
    />
  )
}
