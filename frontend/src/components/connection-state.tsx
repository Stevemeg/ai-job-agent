import { cn } from 'cn'
import type { LiveState } from '@/api/live'
import { useLiveState } from '@/lib/hooks'

const LABELS: Record<LiveState, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
}

/** Whether the page updates by itself right now. */
export function ConnectionState() {
  const state = useLiveState()
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <span
        aria-hidden
        className={cn(
          'size-2 rounded-full',
          state === 'live' ? 'bg-success' : 'animate-pulse bg-current',
        )}
      />
      {LABELS[state]}
    </p>
  )
}
