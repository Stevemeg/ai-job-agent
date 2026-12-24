// From shadcn/ui (new-york), on tokens. role="alert" is announced at once;
// pass role="status" for something less urgent.
import { cn } from 'cn'
import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'

const alertVariants = cva(
  'flex w-full flex-col items-start gap-2 rounded-md border border-border-strong bg-card px-4 py-3',
  {
    variants: {
      variant: {
        default: 'text-card-foreground',
        destructive: 'border-destructive text-destructive',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

function Alert({
  className,
  variant,
  ...props
}: ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Alert }
