import type { ReactNode, Ref } from 'react'
import { useIsPhone } from '@/lib/hooks'
import { ConnectionState } from './connection-state'

/** A page that is one column on the desk: Status, Profile, "not found". */
export function Page({ children }: { children: ReactNode }) {
  return <div className="flex w-full max-w-page flex-col gap-6 px-5 py-6 md:px-8">{children}</div>
}

interface PageTitleProps {
  children: ReactNode
  ref?: Ref<HTMLHeadingElement>
  /** What stands at the other end of the line. */
  aside?: ReactNode
}

/** The page's h1. On a phone the connection is shown here: the bar at the
 * bottom has no room for it. */
export function PageTitle({ children, ref, aside }: PageTitleProps) {
  const phone = useIsPhone()
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h1 ref={ref} tabIndex={-1} className="text-xl leading-tight font-bold max-md:text-2xl">
        {children}
      </h1>
      {phone && <ConnectionState />}
      {aside}
    </div>
  )
}
