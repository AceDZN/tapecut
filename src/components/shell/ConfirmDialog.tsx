import { useShell } from './shellStore'
import { Modal } from './Modal'
import { useEffect, useState } from 'react'
import type { ConfirmRequest } from './shellStore'

export function ConfirmDialog() {
  const confirm = useShell((s) => s.confirm)
  // Keep the last request around so the content doesn't vanish during the exit animation.
  const [shown, setShown] = useState<ConfirmRequest | null>(confirm)
  useEffect(() => {
    if (confirm) setShown(confirm)
  }, [confirm])

  const settle = (ok: boolean) => {
    const c = useShell.getState().confirm
    if (!c) return
    useShell.setState({ confirm: null })
    c.resolve(ok)
  }

  if (!shown) return null
  return (
    <Modal
      open={!!confirm}
      onClose={() => settle(false)}
      title={shown.title}
      width={400}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={() => settle(false)} data-autofocus={shown.danger ? true : undefined}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${shown.danger ? 'sh-btn--danger' : 'btn--primary'}`}
            onClick={() => settle(true)}
            data-autofocus={shown.danger ? undefined : true}
          >
            {shown.confirmLabel}
          </button>
        </>
      }
    >
      <p className="sh-confirm__body">{shown.body}</p>
    </Modal>
  )
}
