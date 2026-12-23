import { Navigate, type RouteObject } from 'react-router'
import { RequireSession } from '@/components/require-session'
import { CrashState, NotFoundState } from '@/components/states'
import { HOME, LOGIN } from '@/lib/return-path'
import { LoginPage } from '@/pages/login'
import { StatusPage } from '@/pages/status'

export const routes: RouteObject[] = [
  { path: LOGIN, element: <LoginPage /> },
  {
    element: <RequireSession />,
    children: [
      {
        // Inside the shell, so that a page that crashes leaves the navigation.
        errorElement: <CrashState />,
        children: [
          { index: true, element: <Navigate to={HOME} replace /> },
          { path: HOME, element: <StatusPage /> },
          { path: '*', element: <NotFoundState /> },
        ],
      },
    ],
  },
]
