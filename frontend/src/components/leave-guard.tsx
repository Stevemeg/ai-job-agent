import { useBlocker } from 'react-router'
import { useUnsaved } from '@/lib/unsaved'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'

interface LeaveDialogProps {
  /** What the button that goes says. */
  leave: string
  text?: string
  onLeave: () => void
  onStay: () => void
}

export function LeaveDialog({
  leave,
  text = 'If you leave now, they are gone.',
  onLeave,
  onStay,
}: LeaveDialogProps) {
  return (
    <Dialog
      title="Your changes are not saved"
      onCancel={onStay}
      actions={
        <>
          <Button onClick={onStay}>Stay here</Button>
          <Button variant="danger" onClick={onLeave}>
            {leave}
          </Button>
        </>
      }
    >
      <p>{text}</p>
    </Dialog>
  )
}

interface LeaveGuardProps {
  unsaved: boolean
  /** The path where the changes are still there, with what is below it. */
  within: string
  /** The user leaves without them. */
  onDiscard?: () => void
}

/** Asks before anything leads away from unsaved changes. */
export function LeaveGuard({ unsaved, within, onDiscard }: LeaveGuardProps) {
  useUnsaved(unsaved)
  const blocker = useBlocker(
    ({ nextLocation: { pathname } }) =>
      unsaved && pathname !== within && !pathname.startsWith(`${within}/`),
  )
  if (blocker.state !== 'blocked') return null
  return (
    <LeaveDialog
      leave="Leave without saving"
      onStay={() => {
        blocker.reset()
      }}
      onLeave={() => {
        onDiscard?.()
        blocker.proceed()
      }}
    />
  )
}
