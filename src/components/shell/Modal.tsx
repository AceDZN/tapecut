import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const EXIT_MS = 140

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  /** Optional line under the title. */
  subtitle?: ReactNode
  children: ReactNode
  footer?: ReactNode
  /** When false, Escape and backdrop clicks are ignored (e.g. mid-export). */
  dismissible?: boolean
  width?: number
  /** Element to focus once closed; defaults to whatever had focus when it opened. */
  returnFocus?: () => HTMLElement | null
  className?: string
}

/** Keep rendering for a moment after `open` turns false so the exit animation can play. */
function usePresence(open: boolean) {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    const id = setTimeout(() => setMounted(false), EXIT_MS)
    return () => clearTimeout(id)
  }, [open])
  return open || mounted
}

export function Modal(props: ModalProps) {
  const present = usePresence(props.open)
  if (!present) return null
  return createPortal(<ModalInner {...props} />, document.body)
}

function ModalInner({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  dismissible = true,
  width = 460,
  returnFocus,
  className,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const pressedOnBackdrop = useRef(false)
  const dismissRef = useRef({ dismissible, onClose })
  dismissRef.current = { dismissible, onClose }

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const panel = panelRef.current
    if (panel) {
      const auto = panel.querySelector<HTMLElement>('[data-autofocus]')
      const first = auto ?? panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel
      first.focus({ preventScroll: true })
    }
    return () => {
      const target = returnFocus?.() ?? previous
      // Defer: the element may be re-enabled in the same commit. Skip it when the
      // panel is still mounted and focused (React StrictMode re-runs this effect in dev).
      requestAnimationFrame(() => {
        if (panel?.isConnected && panel.contains(document.activeElement)) return
        if (target?.isConnected) target.focus({ preventScroll: true })
      })
    }
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Keep app-level shortcuts (timeline Space, Delete, ...) from firing behind the modal.
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (dismissRef.current.dismissible) dismissRef.current.onClose()
      return
    }
    if (e.key !== 'Tab') return
    const panel = panelRef.current
    if (!panel) return
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement,
    )
    if (!items.length) {
      e.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="sh-modal"
      data-state={open ? 'open' : 'closed'}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        // Only a press AND release on the backdrop closes (not a text-selection drag that ends outside).
        if (e.target === e.currentTarget && pressedOnBackdrop.current && dismissible) onClose()
      }}
    >
      <div
        ref={panelRef}
        className={`sh-modal__panel ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{ width }}
      >
        <header className="sh-modal__head">
          <div className="sh-modal__titles">
            <h2 id={titleId} className="sh-modal__title">
              {title}
            </h2>
            {subtitle && <p className="sh-modal__subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="icon-btn sh-modal__close"
            aria-label="Close"
            onClick={onClose}
            disabled={!dismissible}
          >
            <X />
          </button>
        </header>
        <div className="sh-modal__body">{children}</div>
        {footer && <footer className="sh-modal__foot">{footer}</footer>}
      </div>
    </div>
  )
}
