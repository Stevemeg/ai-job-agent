// From shadcn/ui (new-york). Changed: tokens instead of literal sizes and
// dark: variants, no asChild (use buttonVariants on a link), and type="button"
// unless a form asks for a submit.
import { cn } from 'cn'
import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-base font-semibold transition-colors disabled:pointer-events-none disabled:opacity-60 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-link-hover',
        outline: 'border border-input bg-transparent hover:bg-accent hover:text-accent-foreground',
        // Words only. Red for what throws something away.
        quiet: 'text-muted-foreground hover:text-foreground',
        danger: 'text-destructive hover:bg-accent',
        link: 'text-link underline hover:text-link-hover',
      },
      size: {
        default: 'min-h-12 px-5',
        sm: 'min-h-11 px-4',
        // In a line of text or a list: no box, but as high as a finger needs.
        inline: 'min-h-11 px-0',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

function Button({
  className,
  variant,
  size,
  type = 'button',
  ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}

export { Button, buttonVariants }
