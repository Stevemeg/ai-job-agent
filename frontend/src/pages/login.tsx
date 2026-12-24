import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import type { ApiError } from '@/api/errors'
import { checkSession, logIn } from '@/api/session'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCountdown, useDocumentTitle, useSession } from '@/lib/hooks'
import { safeReturnPath } from '@/lib/return-path'

const SET_PASSWORD = 'python -m backend.api.set_password'
/** For a 429 that doesn't say how long. */
const DEFAULT_WAIT_S = 5

const isWrongPassword = (error: ApiError) => error.status === 401 && error.code !== 'no_password'

export function LoginPage() {
  useDocumentTitle('Log in')
  const session = useSession()
  const [params] = useSearchParams()
  const input = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const [wait, startWait] = useCountdown()

  const login = useMutation({
    mutationFn: logIn,
    gcTime: 0, // the mutation cache would keep the password for 5 minutes
    onError: (error) => {
      if (error.status === 429) startWait(error.retryAfterS ?? DEFAULT_WAIT_S)
      if (isWrongPassword(error)) input.current?.select()
    },
  })

  useEffect(() => {
    if (session.status === 'unknown') void checkSession()
  }, [session.status])

  // Logged in just now, or already (another tab, a bookmark of this page).
  if (session.status === 'active') return <Navigate to={safeReturnPath(params.get('next'))} replace />

  const failed = session.status === 'failed' ? session.error : null
  const error = login.isPending ? null : (login.error ?? failed)
  const wrong = error !== null && isWrongPassword(error)
  const throttled = error?.status === 429

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-form flex-col justify-center gap-6 p-4">
      <h1 className="text-2xl leading-tight font-bold">Job Agent</h1>
      {session.status === 'none' && session.reason === 'ended' && !error && (
        <Alert role="status">
          <p>Your session has ended. Log in again to go on.</p>
        </Alert>
      )}
      {error && !wrong && !(throttled && wait === 0) && <LoginProblem error={error} />}
      <Card>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            login.mutate(password)
          }}
        >
          {/* There is one user. Password managers want a name to save. */}
          <input type="text" name="username" autoComplete="username" value="owner" readOnly hidden />
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              ref={input}
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
              }}
              aria-invalid={wrong}
              aria-describedby={wrong ? 'password-error' : undefined}
            />
            {wrong && (
              <p id="password-error" role="alert" className="text-destructive">
                {error.detail}
              </p>
            )}
          </div>
          <Button type="submit" disabled={login.isPending || wait > 0}>
            {login.isPending ? 'Logging in…' : wait > 0 ? `Try again in ${wait} s` : 'Log in'}
          </Button>
        </form>
      </Card>
    </main>
  )
}

function LoginProblem({ error }: { error: ApiError }) {
  if (error.code === 'no_password') {
    return (
      <Alert>
        <p className="font-semibold">No password is set yet</p>
        <p>Set one on the server, then log in here:</p>
        <code className="w-full rounded-sm bg-muted p-2 font-mono text-sm break-words">
          {SET_PASSWORD}
        </code>
        <p>With Docker Compose:</p>
        <code className="w-full rounded-sm bg-muted p-2 font-mono text-sm break-words">
          docker compose run --rm api {SET_PASSWORD}
        </code>
      </Alert>
    )
  }
  if (error.status === 429) {
    // The seconds count down in the button. Here they would be read out each time.
    return (
      <Alert variant="destructive">
        <p className="font-semibold">Too many attempts</p>
        <p>Wait a moment before the next one. The account is not locked.</p>
      </Alert>
    )
  }
  return (
    <Alert variant="destructive">
      <p className="font-semibold">{error.title}</p>
      <p>{error.detail}</p>
      {error.unreachable && <p>Then try to log in again.</p>}
    </Alert>
  )
}
