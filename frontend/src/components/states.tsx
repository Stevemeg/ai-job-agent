/** What a page shows instead of its content: loading, empty, failed, not found. */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { ApiError } from '@/api/errors'
import { Alert } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useDocumentTitle } from '@/lib/hooks'
import { HOME } from '@/lib/return-path'

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col gap-4">
      <span className="sr-only">{label}…</span>
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-24" />
      <Skeleton className="h-24" />
    </div>
  )
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-medium">{title}</p>
      {children !== undefined && <p className="text-muted-foreground">{children}</p>}
    </div>
  )
}

interface ErrorStateProps {
  error: ApiError
  onRetry: () => void
  retrying?: boolean
}

export function ErrorState({ error, onRetry, retrying = false }: ErrorStateProps) {
  return (
    <Alert variant="destructive">
      <p className="font-medium">{error.title}</p>
      <p>{error.detail}</p>
      <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
        {retrying ? 'Trying again…' : 'Try again'}
      </Button>
    </Alert>
  )
}

export function NotFoundState() {
  useDocumentTitle('Page not found')
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-muted-foreground">There is nothing at this address.</p>
      <Link to={HOME} className={buttonVariants({ variant: 'outline' })}>
        Go to Status
      </Link>
    </div>
  )
}

/** The page itself failed: a bug, not an error of the API. */
export function CrashState() {
  return (
    <Alert variant="destructive">
      <h1 className="font-medium">Something went wrong on this page</h1>
      <p>Reloading usually helps. Nothing you saved is lost.</p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          window.location.reload()
        }}
      >
        Reload the page
      </Button>
    </Alert>
  )
}
