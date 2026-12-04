import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Check, CircleAlert, Link2, Link2Off, LoaderCircle, LogIn, Upload } from 'lucide-react'
import { useEditor } from '../../store'
import { authRoutes } from '../../lib/auth'
import { formatTime } from '../../lib/time'
import { checkLink, SITES, type LinkStatus } from '../../lib/linkImport'
import { Modal } from './Modal'
import { openFilePicker } from './files'
import {
  cachedLinkStatus,
  fetchLinkStatus,
  startLinkImport,
  subscribeLinkStatus,
  type LinkImportHandle,
} from './linkImport'
import { useShell } from './shellStore'
import { readLocal, writeLocal } from './platform'

const TIMELINE_PREF_KEY = 'tapecut.linkImport.addToTimeline'

type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'error'; message: string; hint?: string }

type View = 'form' | 'setup' | 'signin'

function viewFor(status: LinkStatus | null): View {
  if (!status) return 'form' // unknown: let the request itself report what's wrong
  if (!status.configured) return 'setup'
  if (status.requiresSignIn && !status.signedIn) return 'signin'
  return 'form'
}

function TargetLine() {
  const target = useEditor((s) => {
    const track = s.tracks.find((t) => t.id === s.selectedTrackId) ?? s.tracks[0]
    return track ? `${track.name} at ${formatTime(s.playhead, { precision: 1 })}` : 'a new track'
  })
  return <>Puts a single track on {target}. Playlists go to your media library only.</>
}

export function LinkImportDialog() {
  const open = useShell((s) => s.linkOpen)
  const url = useShell((s) => s.linkUrl)
  const setUrl = useShell((s) => s.setLinkUrl)
  const close = useShell((s) => s.closeLinkImport)

  const status = useSyncExternalStore(subscribeLinkStatus, cachedLinkStatus)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [showHint, setShowHint] = useState(false)
  const [addToTimeline, setAddToTimeline] = useState(() => readLocal<boolean>(TIMELINE_PREF_KEY, true) !== false)
  const handleRef = useRef<LinkImportHandle | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Fresh outcome each time it opens; re-check setup and sign-in in the background.
  useEffect(() => {
    if (!open) return
    setPhase({ kind: 'idle' })
    setShowHint(checkLink(useShell.getState().linkUrl).ok === false && useShell.getState().linkUrl.trim() !== '')
    void fetchLinkStatus()
  }, [open])

  const view = viewFor(status)

  // The view can change while open (setup or sign-in found out late); keep focus inside the dialog.
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => {
      const panel = document.querySelector('.sh-link')
      if (panel && !panel.contains(document.activeElement)) {
        panel.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
      }
    })
    return () => cancelAnimationFrame(id)
  }, [open, view])

  const check = checkLink(url)
  const starting = phase.kind === 'starting'
  const recognized = check.ok ? check.site.id : null

  const onClose = () => {
    // Closing never stops an import: it carries on in the Library.
    handleRef.current?.detach()
    handleRef.current = null
    close()
  }

  const submit = async () => {
    if (starting) return
    if (!check.ok) {
      setShowHint(true)
      inputRef.current?.focus()
      return
    }
    setPhase({ kind: 'starting' })
    const handle = startLinkImport(check.url, { addToTimeline })
    handleRef.current = handle
    const res = await handle.result
    // Accepted: don't offer the same link again next time the dialog opens.
    if (res.ok && useShell.getState().linkUrl.trim() === url.trim()) setUrl('')
    if (handleRef.current !== handle) return // dialog closed meanwhile; the controller reports
    handleRef.current = null
    if (res.ok) {
      close()
      return
    }
    if (res.code === 'canceled') return setPhase({ kind: 'idle' })
    if (res.code === 'sign_in' || res.code === 'not_configured') {
      setPhase({ kind: 'idle' })
      await fetchLinkStatus()
      return
    }
    setPhase({ kind: 'error', message: res.error, hint: res.hint })
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const toggleTimeline = () =>
    setAddToTimeline((v) => {
      writeLocal(TIMELINE_PREF_KEY, !v)
      return !v
    })

  const browseInstead = () => {
    onClose()
    openFilePicker()
  }

  if (view === 'setup') {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title="Import from link"
        width={480}
        className="sh-link"
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn btn--primary" onClick={browseInstead} data-autofocus>
              <Upload />
              Browse files
            </button>
          </>
        }
      >
        <div className="sh-link__notice">
          <span className="sh-link__notice-icon" aria-hidden="true">
            <Link2Off />
          </span>
          <div>
            <p className="sh-link__notice-title">Link import isn’t set up on this server</p>
            <p className="sh-link__notice-text">
              It needs a key for the download service. Set <code className="sh-link__code">SAVER_API_KEY</code> in the
              server’s environment and restart it.
            </p>
            <p className="sh-link__notice-text">Meanwhile, you can import audio and video files from your device.</p>
          </div>
        </div>
      </Modal>
    )
  }

  if (view === 'signin') {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title="Import from link"
        width={480}
        className="sh-link"
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={browseInstead}>
              Browse files instead
            </button>
            <a className="btn btn--primary" href={authRoutes.signIn} data-autofocus>
              <LogIn />
              Sign in
            </a>
          </>
        }
      >
        <div className="sh-link__notice">
          <span className="sh-link__notice-icon" aria-hidden="true">
            <LogIn />
          </span>
          <div>
            <p className="sh-link__notice-title">Sign in to import from a link</p>
            <p className="sh-link__notice-text">
              Links are fetched by a shared download service, so this is for signed-in users. Your project is saved in
              this browser and will be here when you come back.
            </p>
          </div>
        </div>
      </Modal>
    )
  }

  let rowState: 'sites' | 'recognized' | 'hint' | 'starting' = 'sites'
  if (starting) rowState = 'starting'
  else if (check.ok) rowState = 'recognized'
  else if (showHint && check.reason !== 'empty') rowState = 'hint'

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import from link"
      subtitle="Bring in the audio from a SoundCloud, YouTube, X or Facebook link."
      width={520}
      className="sh-link"
      footer={
        <>
          <span className="sh-link__fineprint">Only import audio you have the right to use.</span>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            {starting ? 'Close' : 'Cancel'}
          </button>
          <button
            type="submit"
            form="sh-link-form"
            className="btn btn--primary sh-link__submit"
            disabled={starting}
            aria-disabled={!check.ok || undefined}
          >
            {starting ? <LoaderCircle className="sh-spin" aria-hidden="true" /> : <Link2 aria-hidden="true" />}
            {starting ? 'Reading link…' : phase.kind === 'error' ? 'Try again' : 'Import'}
            {!starting && <kbd className="kbd sh-kbd--on-accent">↵</kbd>}
          </button>
        </>
      }
    >
      <form
        id="sh-link-form"
        className="sh-link__form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="sh-link__field" data-state={rowState === 'hint' ? 'invalid' : recognized ? 'ok' : undefined}>
          <Link2 className="sh-link__field-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="sh-link__input"
            type="url"
            inputMode="url"
            value={url}
            readOnly={starting}
            placeholder="Paste a link, e.g. soundcloud.com/artist/track"
            aria-label="Link to import"
            aria-invalid={rowState === 'hint' || undefined}
            aria-describedby="sh-link-row"
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            data-autofocus
            onChange={(e) => {
              setUrl(e.target.value)
              if (!e.target.value.trim()) setShowHint(false)
              if (phase.kind === 'error') setPhase({ kind: 'idle' })
            }}
            onPaste={() => setShowHint(true)}
            onBlur={() => url.trim() && setShowHint(true)}
          />
        </div>

        <div id="sh-link-row" className="sh-link__row" data-state={rowState} aria-live="polite">
          {rowState === 'starting' ? (
            <span className="sh-link__status">
              Asking the service to read the link. You can close this window; the import carries on in your media
              library.
            </span>
          ) : rowState === 'hint' ? (
            <span className="sh-link__status sh-link__status--warn">
              <CircleAlert aria-hidden="true" />
              {check.ok
                ? null
                : check.reason === 'unsupported'
                  ? 'That link isn’t from SoundCloud, YouTube, X or Facebook.'
                  : 'That doesn’t look like a link. Paste the full address of a track or video.'}
            </span>
          ) : (
            <>
              <span className="sh-link__status" data-ok={recognized ? true : undefined}>
                {check.ok ? (
                  <>
                    <Check aria-hidden="true" />
                    {check.site.name} link
                  </>
                ) : (
                  'Works with'
                )}
              </span>
              <ul className="sh-link__sites" aria-label="Supported sites">
                {SITES.map((site) => (
                  <li
                    key={site.id}
                    className="sh-link__site"
                    data-site={site.id}
                    data-active={recognized === site.id || undefined}
                    data-dim={(recognized && recognized !== site.id) || undefined}
                  >
                    <span className="sh-link__site-dot" aria-hidden="true" />
                    {site.name}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={addToTimeline}
          className="sh-switch-row sh-link__switch"
          onClick={toggleTimeline}
          disabled={starting}
        >
          <span className="sh-switch-row__text">
            <span className="sh-switch-row__title">Add to timeline</span>
            <span className="sh-switch-row__desc">
              <TargetLine />
            </span>
          </span>
          <span className="sh-switch" aria-hidden="true">
            <span className="sh-switch__knob" />
          </span>
        </button>

        {phase.kind === 'error' && (
          <div className="sh-alert" role="alert">
            <CircleAlert />
            <span>
              {phase.message}
              {phase.hint && <span className="sh-link__alert-hint">{phase.hint}</span>}
            </span>
          </div>
        )}
      </form>
    </Modal>
  )
}
