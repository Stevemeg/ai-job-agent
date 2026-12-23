// The browser's own checkbox with its label: the whole line can be pressed.
import { cn } from 'cn'
import type { ComponentProps, ReactNode } from 'react'

interface CheckboxProps extends Omit<ComponentProps<'input'>, 'type'> {
  children: ReactNode
}

function Checkbox({ children, className, ...props }: CheckboxProps) {
  return (
    <label className={cn('flex min-h-11 cursor-pointer items-center gap-3', className)}>
      <input
        type="checkbox"
        data-slot="checkbox"
        className="size-5.5 shrink-0 scroll-mb-40 accent-primary"
        {...props}
      />
      {children}
    </label>
  )
}

export { Checkbox }
