import { useMutation } from '@tanstack/react-query'
import { cn } from 'cn'
import { LogOut } from 'lucide-react'
import { useEffect } from 'react'
import { NavLink, Outlet } from 'react-router'
import { live } from '@/api/live'
import { logOut } from '@/api/session'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConnectionState } from './connection-state'
import { ThemeSwitch } from './theme-switch'

/** Only pages that exist. */
const PAGES = [{ to: '/status', label: 'Status' }]

export function AppShell() {
  useEffect(() => {
    live.start()
    return () => {
      live.stop()
    }
  }, [])
  const logout = useMutation({ mutationFn: logOut })

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#content"
        className="sr-only rounded-md bg-card px-3 py-2 focus:not-sr-only focus:absolute focus:m-2"
      >
        Skip to the content
      </a>
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-page flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <span className="font-semibold">AI Job Agent</span>
          {/* On a phone the navigation gets a row of its own. */}
          <nav aria-label="Main" className="order-last w-full sm:order-none sm:w-auto sm:flex-1">
            <ul className="flex gap-1 overflow-x-auto">
              {PAGES.map((page) => (
                <li key={page.to}>
                  <NavLink
                    to={page.to}
                    className={({ isActive }) =>
                      cn(
                        'block rounded-md px-3 py-2 text-sm font-medium hover:bg-accent',
                        isActive ? 'bg-accent text-accent-foreground' : 'text-muted-foreground',
                      )
                    }
                  >
                    {page.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ConnectionState />
            <ThemeSwitch />
            <Button
              variant="ghost"
              size="sm"
              disabled={logout.isPending}
              onClick={() => {
                logout.mutate()
              }}
            >
              <LogOut aria-hidden />
              {/* Only the icon where there is no room for more. */}
              <span className="sr-only sm:not-sr-only">Log out</span>
            </Button>
          </div>
        </div>
      </header>
      <main id="content" className="mx-auto flex w-full max-w-page flex-1 flex-col gap-6 p-4 sm:py-8">
        {logout.isError && (
          <Alert variant="destructive">
            <p className="font-medium">You are still logged in</p>
            <p>{logout.error.detail}</p>
          </Alert>
        )}
        <Outlet />
      </main>
    </div>
  )
}
