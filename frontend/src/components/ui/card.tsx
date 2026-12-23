// From shadcn/ui (new-york), on tokens: a white sheet on the desk, without a
// border or a shadow, and never inside another. The title is a real heading.
import { cn } from 'cn'
import type { ComponentProps } from 'react'

function Card({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      data-slot="card"
      className={cn(
        'flex flex-col gap-4 rounded-md bg-card p-5 text-card-foreground',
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
      className={cn('text-lg leading-tight font-semibold', className)}
      {...props}
    >
      {children}
    </h2>
  )
}

export { Card, CardTitle }
