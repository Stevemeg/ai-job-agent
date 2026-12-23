// From shadcn/ui (new-york), on tokens. The title is a real heading.
import { cn } from 'cn'
import type { ComponentProps } from 'react'

function Card({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      data-slot="card"
      className={cn(
        'flex flex-col gap-4 rounded-lg border bg-card p-5 text-card-foreground shadow-sm',
        className,
      )}
      {...props}
    />
  )
}

function CardTitle({ className, children, ...props }: ComponentProps<'h2'>) {
  return (
    <h2
      data-slot="card-title"
      className={cn('text-base leading-tight font-semibold', className)}
      {...props}
    >
      {children}
    </h2>
  )
}

export { Card, CardTitle }
