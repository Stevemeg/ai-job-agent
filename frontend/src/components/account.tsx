import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { logOut } from '@/api/session'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useHasUnsaved } from '@/lib/unsaved'
import { LeaveDialog } from './leave-guard'
import { ThemeSwitch } from './theme-switch'

/** The theme and the logout: at the foot of the side menu, and on a phone,
 * where the menu is a bar with no room for them, on the Status page. */
export function Account() {
  const logout = useMutation({ mutationFn: logOut })
  const unsaved = useHasUnsaved()
  const [asking, setAsking] = useState(false)
  return (
    <div className="flex flex-col items-start gap-1">
      <ThemeSwitch />
      <Button
        variant="quiet"
        size="inline"
        className="text-sm font-normal"
        disabled={logout.isPending}
        onClick={() => {
          if (unsaved) setAsking(true)
          else logout.mutate()
        }}
      >
        Log out
      </Button>
      {asking && (
        <LeaveDialog
          leave="Log out without saving"
          onStay={() => {
            setAsking(false)
          }}
          onLeave={() => {
            setAsking(false)
            logout.mutate()
          }}
        />
      )}
      {logout.isError && (
        <Alert variant="destructive">
          <p className="font-semibold">You are still logged in</p>
          <p>{logout.error.detail}</p>
        </Alert>
      )}
    </div>
  )
}
