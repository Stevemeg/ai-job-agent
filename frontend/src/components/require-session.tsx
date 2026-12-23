import { useEffect, useState } from 'react'
import { Navigate, useLocation } from 'react-router'
import { checkSession } from '@/api/session'
import { useSession } from '@/lib/hooks'
import { LOGIN, loginPath } from '@/lib/return-path'
import { AppShell } from './app-shell'
import { ErrorState, LoadingState } from './states'

/** Everything but the login page is behind this. The server decides what may
 * be read; this only decides what to show. */
export function RequireSession() {
  const session = useSession()
  const location = useLocation()
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    if (session.status === 'unknown') void checkSession()
  }, [session.status])

  if (session.status === 'active') return <AppShell />
  if (session.status === 'none') {
    const to = session.reason === 'logout' ? LOGIN : loginPath(location)
    return <Navigate to={to} replace />
  }
  return (
    <main className="mx-auto max-w-page p-4">
      {session.status === 'unknown' ? (
        <LoadingState />
      ) : (
        <ErrorState
          error={session.error}
          retrying={retrying}
          onRetry={() => {
            setRetrying(true)
            void checkSession().finally(() => {
              setRetrying(false)
            })
          }}
        />
      )}
    </main>
  )
}
