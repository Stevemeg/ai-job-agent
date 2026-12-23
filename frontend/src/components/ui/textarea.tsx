// From shadcn/ui (new-york), on tokens. It grows with its text where the
// browser can do that; `rows` is for the others.
import { cn } from 'cn'
import type { ComponentProps } from 'react'

function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'field-sizing-content w-full min-w-0 scroll-mb-40 rounded-md border border-input bg-card px-3.5 py-3 text-lg placeholder:text-muted-foreground read-only:opacity-60 aria-invalid:border-2 aria-invalid:border-destructive md:text-base',
        className,
      )}
      {...props}
    />
  )
}

export { Textarea }
