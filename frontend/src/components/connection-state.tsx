import { cn } from 'cn'
import type { LiveState } from '@/api/live'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { useLiveState } from '@/lib/hooks'

const SHOWN: Record<LiveState, { label: string; variant: BadgeVariant; pulse: boolean }> = {
  connecting: { label: 'Connecting…', variant: 'neutral', pulse: true },
  live: { label: 'Live', variant: 'success', pulse: false },
  reconnecting: { label: 'Reconnecting…', variant: 'warning', pulse: true },
}

/** Whether the page updates by itself right now. */
export function ConnectionState() {
  const { label, variant, pulse } = SHOWN[useLiveState()]
  return (
    <Badge variant={variant} role="status">
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full bg-current', pulse && 'animate-pulse')}
      />
      {label}
    </Badge>
  )
}
