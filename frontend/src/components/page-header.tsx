/** The top of a page with tabs: Agent and Profile. A tab is a page with an
 * address of its own. */
import { cn } from 'cn'
import type { ReactNode } from 'react'
import { NavLink } from 'react-router'
import { PageTitle } from './page'

export interface PageTab {
  to: string
  label: string
}

/** How a tab looks, also those of an application. */
export const tabClass = ({ isActive }: { isActive: boolean }): string =>
  cn(
    'inline-flex min-h-11 items-center border-b-3',
    isActive
      ? 'border-foreground font-semibold'
      : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
  )

interface PageHeaderProps {
  title: string
  /** The line below it. */
  about: string
  tabs: PageTab[]
  /** Buttons at the other end. */
  children?: ReactNode
}

export function PageHeader({ title, about, tabs, children }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-2 border-b px-5 pt-6 md:px-8">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-md:basis-full md:flex-1 md:basis-80">
          <PageTitle large>{title}</PageTitle>
          <p className="mt-1 max-w-prose text-muted-foreground">{about}</p>
        </div>
        {children && <div className="flex flex-wrap gap-3">{children}</div>}
      </div>
      <nav aria-label={title}>
        <ul className="flex flex-wrap gap-x-6">
          {tabs.map(({ to, label }) => (
            <li key={to}>
              <NavLink end to={to} className={tabClass}>
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  )
}
