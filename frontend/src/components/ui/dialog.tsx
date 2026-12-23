// The browser's own modal <dialog>: it keeps the focus inside, closes with
// Escape and gives the focus back. (Radix injects a <style>, which the CSP
// blocks.)
import { useEffect, useId, useRef, type ReactNode } from 'react'

interface DialogProps {
  title: string
  children: ReactNode
  /** The buttons. The first one has the focus: make it the harmless one. */
  actions: ReactNode
  /** Escape. */
  onCancel: () => void
}

/** Open as long as it is rendered. */
export function Dialog({ title, children, actions, onCancel }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => {
      element?.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
      className="m-auto w-full max-w-form rounded-md border border-border-strong bg-card p-5 text-card-foreground backdrop:bg-foreground/40"
    >
      <h2 id={id} className="text-lg leading-tight font-semibold">
        {title}
      </h2>
      <div className="mt-2">{children}</div>
      <div className="mt-5 flex flex-wrap gap-3">{actions}</div>
    </dialog>
  )
}
