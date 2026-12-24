import '@/styles/index.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { queryClient } from '@/api/query-client'
import { ErrorBoundary } from '@/components/error-boundary'
import { followSystemTheme } from '@/lib/theme'
import { routes } from '@/routes'

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')

// Here, because not every page has the switch.
followSystemTheme()

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createBrowserRouter(routes)} />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
)
