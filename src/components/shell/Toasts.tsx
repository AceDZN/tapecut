import { useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { useEditor } from '../../store'
import type { Toast } from '../../types'

const EXIT_MS = 180
const ICONS = { success: CircleCheck, error: CircleAlert, info: Info } as const

type Shown = Toast & { leaving?: boolean }

export function Toasts() {
  const toasts = useEditor((s) => s.toasts)
  const dismiss = useEditor((s) => s.dismissToast)
  const [items, setItems] = useState<Shown[]>([])

  // Mirror the store but keep removed toasts briefly so they can animate out.
  useEffect(() => {
    setItems((prev) => {
      const live = new Set(toasts.map((t) => t.id))
      const next: Shown[] = prev.map((p) => (live.has(p.id) || p.leaving ? p : { ...p, leaving: true }))
      for (const t of toasts) if (!prev.some((p) => p.id === t.id)) next.push(t)
      return next
    })
  }, [toasts])

  const hasLeaving = items.some((i) => i.leaving)
  useEffect(() => {
    if (!hasLeaving) return
    const id = setTimeout(() => setItems((prev) => prev.filter((p) => !p.leaving)), EXIT_MS)
    return () => clearTimeout(id)
  }, [hasLeaving, items])

  return (
    <div className="sh-toasts" role="status" aria-live="polite" aria-atomic="false">
      {items.map((t) => {
        const Icon = ICONS[t.kind]
        return (
          <button
            key={t.id}
            type="button"
            className={`sh-toast sh-toast--${t.kind}`}
            data-leaving={t.leaving || undefined}
            onClick={() => dismiss(t.id)}
            aria-label={`${t.message}${t.detail ? `. ${t.detail}` : ''}. Click to dismiss`}
          >
            <Icon className="sh-toast__icon" aria-hidden="true" />
            <span className="sh-toast__text">
              <span className="sh-toast__msg">{t.message}</span>
              {t.detail && <span className="sh-toast__detail">{t.detail}</span>}
            </span>
            <X className="sh-toast__x" aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
