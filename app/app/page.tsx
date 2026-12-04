import type { Metadata } from 'next'
import { Editor } from './Editor'

export const metadata: Metadata = {
  title: 'Editor · Tapecut',
}

export default function EditorPage() {
  return (
    <div className="editor-viewport">
      <Editor />
    </div>
  )
}
