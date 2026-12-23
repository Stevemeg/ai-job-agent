// From shadcn/ui (new-york), on tokens. The text is larger on phones: iOS zooms
// into a field with less than 16 px.
import { cn } from 'cn'
import type { ComponentProps } from 'react'

function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      className={cn(
        'h-12 w-full min-w-0 rounded-md border border-input bg-card px-3 text-lg placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive md:text-base',
        className,
      )}
      {...props}
    />
  )
}

export { Input }
