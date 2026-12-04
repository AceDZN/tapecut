'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { NavLinks } from './NavLinks'
import { CloseIcon, MenuIcon } from './Icons'

/** Below the header breakpoint: a toggle that drops a panel under the sticky header. */
export function MobileMenu({ children }: { children?: ReactNode }) {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [lastPath, setLastPath] = useState(pathname)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  // Close when the route changes (e.g. browser back) without an effect round-trip.
  if (pathname !== lastPath) {
    setLastPath(pathname)
    if (open) setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <div ref={rootRef} className="st-menu">
      <button
        ref={buttonRef}
        type="button"
        className="st-menu__toggle"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <CloseIcon size={20} /> : <MenuIcon size={20} />}
      </button>
      <div id={panelId} className="st-menu__panel" hidden={!open}>
        <nav aria-label="Main">
          <NavLinks className="st-menu__links" onNavigate={() => setOpen(false)} />
        </nav>
        <div className="st-menu__account">
          {children}
          <Link href="/app" className="btn btn--primary st-menu__editor" onClick={() => setOpen(false)}>
            Open the editor
          </Link>
        </div>
        <nav aria-label="Legal" className="st-menu__legal">
          <Link href="/terms" onClick={() => setOpen(false)}>
            Terms
          </Link>
          <Link href="/privacy" onClick={() => setOpen(false)}>
            Privacy
          </Link>
        </nav>
      </div>
    </div>
  )
}
