'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, Copy, LockKeyhole, Mail, Play } from 'lucide-react'
import { Logo } from './Logo'
import { Wave } from '@/components/site/Wave'
import { music, speech, waveform } from '@/components/site/waveform'
import './mobile-handoff.css'

const SOURCE = waveform(
  65,
  41,
  speech([
    [0, 0.29],
    [0.3, 0.7],
    [0.72, 1],
  ]),
)
const TRACK = waveform(50, 12, music())

export function MobileHandoff() {
  const [editorUrl, setEditorUrl] = useState('')
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const copyField = useRef<HTMLInputElement>(null)
  useEffect(() => {
    setEditorUrl(`${window.location.origin}/app`)
  }, [])
  useEffect(() => {
    if (copyError) {
      copyField.current?.focus()
      copyField.current?.select()
    }
  }, [copyError])

  async function copyLink() {
    try {
      if (!editorUrl || !navigator.clipboard) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(editorUrl)
      setCopied(true)
      setCopyError(false)
    } catch {
      setCopyError(true)
      setCopied(false)
    }
  }

  return (
    <div className="mobile-handoff">
      <header className="mobile-handoff__header">
        <Logo href="/" />
        <Link href="/">Home</Link>
      </header>
      <main className="mobile-handoff__main">
        <div className="handoff-monitor" role="img" aria-label="Tapecut's audio editor on a desktop computer">
          <div className="handoff-monitor__screen">
            <div className="handoff-monitor__bar">
              <Logo />
              <Play size={14} fill="currentColor" />
              <span>00:01:14.230</span>
            </div>
            <div className="handoff-monitor__wave">
              <Wave values={SOURCE} />
              <span>
                <b>
                  <Wave values={SOURCE} />
                </b>
                <i />
                <i />
              </span>
            </div>
            <div className="handoff-monitor__pill">Drag to timeline</div>
            <div className="handoff-monitor__tracks">
              {[0, 1, 2].map((n) => (
                <div className={`handoff-monitor__track handoff-monitor__track--${n}`} key={n}>
                  <Play size={10} fill="currentColor" />
                  <span>
                    <Wave values={TRACK} />
                  </span>
                </div>
              ))}
            </div>
          </div>
          <div className="handoff-monitor__stand" />
        </div>
        <h1>
          Open Tapecut
          <br />
          on a computer.
        </h1>
        <p className="mobile-handoff__lead">
          Cut samples and arrange them on a timeline in your desktop browser.
        </p>
        <div className="mobile-handoff__actions">
          <a
            className="mobile-handoff__email"
            href={`mailto:?subject=${encodeURIComponent('A little sound project for later')}&body=${encodeURIComponent(`Open Tapecut on your computer to cut, arrange, and export audio:\n\n${editorUrl || 'https://tapecut.app/app'}`)}`}
          >
            <Mail size={26} />
            Email me the link
          </a>
          <button
            className={`mobile-handoff__copy${copied ? ' is-copied' : ''}`}
            type="button"
            onClick={copyLink}
          >
            {copied ? <Check size={26} /> : <Copy size={26} />}
            {copied ? 'Link copied' : 'Copy editor link'}
          </button>
          <div className="mobile-handoff__status" role="status" aria-live="polite">
            {copied && (
              <>
                <Check size={18} />
                <span>Ready to paste</span>
                <code>{editorUrl.replace(/^https?:\/\//, '')}</code>
              </>
            )}
            {copyError && (
              <label>
                Copy this link:
                <input ref={copyField} readOnly value={editorUrl} aria-label="Editor link to copy" />
              </label>
            )}
          </div>
        </div>
        <p className="mobile-handoff__privacy">
          <LockKeyhole size={22} />
          <span>Files stay on the device you edit on.</span>
        </p>
      </main>
    </div>
  )
}
