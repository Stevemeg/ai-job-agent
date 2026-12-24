/** The bar at the bottom of the sheet, and what replaces it after each step
 * (docs/design/u3/screens/InboxStates.png). */
import { cn } from 'cn'
import type { ReactNode, Ref } from 'react'
import type { ApiError } from '@/api/errors'
import { Alert } from '@/components/ui/alert'

interface BarProps {
  children: ReactNode
  /** The page keeps the navigation at the bottom of a phone. */
  aboveNavigation?: boolean
}

export function Bar({ children, aboveNavigation = false }: BarProps) {
  return (
    <footer
      className={cn(
        'sticky bottom-0 mt-auto flex flex-col gap-3 border-t bg-card px-5 py-4 md:px-8',
        aboveNavigation && 'max-md:bottom-15',
      )}
    >
      {children}
    </footer>
  )
}

/** Buttons with the sentence that says what they do. */
export function Actions({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {children}
      {hint && <p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">{hint}</p>}
    </div>
  )
}

interface PanelProps {
  /** Has the focus after a decision. */
  ref?: Ref<HTMLHeadingElement>
  title: string
  children: ReactNode
  actions?: ReactNode
}

/** What is said here changes by itself, from "Building your files" to "Ready to
 * apply", so it is read out too. */
export function Panel({ ref, title, children, actions }: PanelProps) {
  return (
    <>
      <div role="status" className="max-w-prose">
        <h3 ref={ref} tabIndex={-1} className="text-lg leading-tight font-semibold">
          {title}
        </h3>
        <div className="mt-1">{children}</div>
      </div>
      {actions && <Actions>{actions}</Actions>}
    </>
  )
}

/** The request failed. The buttons are still there, and work. */
export function Failure({ error }: { error: ApiError }) {
  return (
    <Alert variant="destructive">
      <p className="font-semibold">{error.title}</p>
      <p>{error.detail}</p>
    </Alert>
  )
}
