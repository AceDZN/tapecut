'use client'

import dynamic from 'next/dynamic'

// The editor touches window, AudioContext, IndexedDB and Workers at module
// scope, so it must never be imported on the server.
export const Editor = dynamic(() => import('@/components/shell/App').then((m) => m.App), {
  ssr: false,
  loading: EditorLoading,
})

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
