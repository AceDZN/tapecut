import { create } from 'zustand'

export interface ConfirmRequest {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
}

interface ShellState {
  exportOpen: boolean
  shortcutsOpen: boolean
  confirm: (ConfirmRequest & { resolve: (ok: boolean) => void }) | null
  setExportOpen: (open: boolean) => void
  setShortcutsOpen: (open: boolean) => void
}

/** UI-only state of the shell (modals). Kept out of the editor store on purpose. */
export const useShell = create<ShellState>()((set) => ({
  exportOpen: false,
  shortcutsOpen: false,
  confirm: null,
  setExportOpen: (exportOpen) => set({ exportOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
}))

export function askConfirm(req: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => {
    useShell.getState().confirm?.resolve(false)
    useShell.setState({ confirm: { ...req, resolve } })
  })
}

/**
 * Imperative hooks the mounted sampler registers so global shortcuts
 * (A, Shift+Space) can reach it without lifting its local state.
 */
export const samplerActions: {
  addToTimeline?: () => void
  togglePreview?: () => void
} = {}
