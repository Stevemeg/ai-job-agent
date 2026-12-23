import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { Activity, BriefcaseBusiness, Flag, Inbox, UserRound, type LucideIcon } from 'lucide-react'
import { useEffect } from 'react'
import { NavLink, Outlet, useMatches } from 'react-router'
import { live } from '@/api/live'
import { overviewQuery } from '@/api/queries'
import { AGENT } from '@/agent/tabs'
import { INBOX } from '@/inbox/tabs'
import { JOBS } from '@/jobs/filters'
import { useIsPhone } from '@/lib/hooks'
import { PROFILE } from '@/profile/tabs'
import { TRACKER } from '@/tracker/jobs'
import { Account } from './account'
import { ConnectionState } from './connection-state'

interface NavPage {
  to: string
  label: string
  icon: LucideIcon
}

/** Only pages that exist. */
const PAGES: NavPage[] = [
  { to: INBOX, label: 'Inbox', icon: Inbox },
  { to: JOBS, label: 'Jobs', icon: BriefcaseBusiness },
  { to: TRACKER, label: 'Tracker', icon: Flag },
  { to: PROFILE, label: 'Profile', icon: UserRound },
  { to: AGENT, label: 'Agent', icon: Activity },
]

/** A route's `handle`, for the shell around it. */
export interface RouteHandle {
  /** The page has a bar of its own at the bottom of a phone, which takes the
   * place of the navigation. */
  ownBar?: boolean
}

function hasOwnBar(handle: unknown): boolean {
  return typeof handle === 'object' && handle !== null && 'ownBar' in handle && handle.ownBar === true
}

export function AppShell() {
  useEffect(() => {
    live.start()
    return () => {
      live.stop()
    }
  }, [])
  const phone = useIsPhone()
  const ownBar = useMatches().some((match) => hasOwnBar(match.handle))

  return (
    <div className="min-h-dvh md:flex">
      <a
        href="#content"
        className="sr-only z-20 rounded-md bg-card px-3 py-2 focus:not-sr-only focus:fixed focus:m-2"
      >
        Skip to the content
      </a>
      <header className="md:sticky md:top-0 md:flex md:h-dvh md:w-nav md:shrink-0 md:flex-col md:overflow-y-auto md:px-3 md:py-5">
        {!phone && <p className="px-3 pt-1 pb-5 text-lg leading-tight font-bold">Job Agent</p>}
        {!(phone && ownBar) && <Navigation />}
        {!phone && (
          <div className="mt-auto flex flex-col gap-2 px-3 pt-4">
            <ConnectionState />
            <Account />
          </div>
        )}
      </header>
      {/* On a phone the last lines must not end up behind the bar. */}
      <main id="content" className={cn('min-w-0 flex-1', !ownBar && 'max-md:pb-16')}>
        <Outlet />
      </main>
    </div>
  )
}

/** A menu at the side, or a bar at the bottom of a phone. */
function Navigation() {
  const { data } = useQuery(overviewQuery)
  const waiting = data?.waiting_for_you ?? 0
  return (
    <nav
      aria-label="Main"
      className="max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-10 max-md:border-t max-md:bg-card"
    >
      <ul className="flex md:flex-col md:gap-1">
        {PAGES.map(({ to, label, icon: Icon }) => (
          <li key={to} className="max-md:flex-1">
            <NavLink
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex items-center max-md:min-h-15 max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:text-xs',
                  'md:min-h-11 md:justify-between md:rounded-md md:px-3',
                  isActive
                    ? 'font-semibold max-md:font-bold md:bg-nav-current md:text-nav-current-foreground'
                    : 'font-medium max-md:text-muted-foreground md:hover:bg-accent',
                )
              }
            >
              <span className="relative md:hidden">
                <Icon aria-hidden />
                {to === INBOX && waiting > 0 && (
                  <span
                    aria-hidden
                    className="absolute -top-1 left-4 min-w-5 rounded-full bg-nav-current px-1 text-center text-xs leading-normal font-semibold text-nav-current-foreground tabular-nums"
                  >
                    {waiting}
                  </span>
                )}
              </span>
              {label}{' '}
              {to === INBOX && waiting > 0 && (
                <span className="tabular-nums max-md:sr-only">
                  {waiting} <span className="sr-only">waiting for you</span>
                </span>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
