// From shadcn/ui (new-york), without Radix: a plain label does the same here.
import { cn } from 'cn'
import type { ComponentProps } from 'react'

function Label({ className, htmlFor, ...props }: ComponentProps<'label'> & { htmlFor: string }) {
  return (
    <label
      data-slot="label"
      htmlFor={htmlFor}
      className={cn('text-sm leading-none font-medium select-none', className)}
      {...props}
    />
  )
}

export { Label }
