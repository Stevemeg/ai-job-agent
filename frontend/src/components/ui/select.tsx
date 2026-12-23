// The browser's own select, in the Input's shape: it works with a keyboard and
// on a phone as it is.
import { cn } from 'cn'
import type { ComponentProps } from 'react'

function Select({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      data-slot="select"
      className={cn(
        'h-12 w-full min-w-0 cursor-pointer rounded-md border border-input bg-card px-3 text-lg disabled:cursor-not-allowed disabled:opacity-60 md:text-base',
        className,
      )}
      {...props}
    />
  )
}

export { Select }
