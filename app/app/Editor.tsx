'use client'

import dynamic from 'next/dynamic'
import { useSyncExternalStore } from 'react'
import { MobileHandoff } from '@/components/shell/MobileHandoff'

// The editor touches window, AudioContext, IndexedDB and Workers at module
// scope, so it must never be imported on the server.
const DesktopEditor = dynamic(() => import('@/components/shell/App').then((m) => m.App), {
  ssr: false,
  loading: EditorLoading,
})

const desktopQuery = '(min-width: 1100px) and (min-height: 650px)'
function subscribeViewport(onChange: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export function Editor() {
  const desktop = useSyncExternalStore(
    subscribeViewport,
    () => window.matchMedia(desktopQuery).matches,
    () => null,
  )
  if (desktop === null) return <EditorLoading />
  return desktop ? <DesktopEditor /> : <MobileHandoff />
}

function EditorLoading() {
  return (
    <div
      role="status"
      aria-label="Loading the editor"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        background: 'var(--bg-0, #0b0c0f)',
        color: 'var(--text-faint, #6a7080)',
        fontSize: 'var(--fs-sm, 12px)',
      }}
    >
      Loading editor…
    </div>
  )
}
