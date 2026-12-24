import { QueryClientProvider } from '@tanstack/react-query'
import { act, render } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { queryClient } from '@/api/query-client'
import { ErrorBoundary } from '@/components/error-boundary'
import { routes as appRoutes } from '@/routes'

/** The whole app at a path, as main.tsx sets it up. */
export function renderApp(path: string, routes = appRoutes) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorBoundary>,
  )
  return {
    /** Where the app is now: path, query and hash. */
    location: () => {
      const { pathname, search, hash } = router.state.location
      return pathname + search + hash
    },
    /** The browser's back button. */
    back: () => act(() => router.navigate(-1)),
  }
}
