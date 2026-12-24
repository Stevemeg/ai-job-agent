import { Navigate, type RouteObject } from 'react-router'
import { AGENT, MEMORY } from '@/agent/tabs'
import type { RouteHandle } from '@/components/app-shell'
import { RequireSession } from '@/components/require-session'
import { CrashState, NotFoundState } from '@/components/states'
import { ApplicationSheet } from '@/inbox/sheet'
import { EmptyInbox } from '@/inbox/empty'
import { JOBS } from '@/jobs/filters'
import { JobSheet } from '@/jobs/sheet'
import { HOME, LOGIN } from '@/lib/return-path'
import { INBOX } from '@/inbox/tabs'
import { AgentPage } from '@/pages/agent'
import { ComparePage } from '@/pages/compare'
import { InboxPage } from '@/pages/inbox'
import { JobsPage, NoJobOpen } from '@/pages/jobs'
import { LoginPage } from '@/pages/login'
import { MemoryPage } from '@/pages/memory'
import { ProfilePage } from '@/pages/profile'
import { NoTrackedJobOpen, TrackerPage } from '@/pages/tracker'
import { COMPARE, PROFILE } from '@/profile/tabs'
import { AddJob } from '@/tracker/add'
import { TRACKER } from '@/tracker/jobs'
import { TrackedJobSheet } from '@/tracker/sheet'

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
          {
            path: INBOX,
            element: <InboxPage />,
            children: [
              { index: true, element: <EmptyInbox /> },
              {
                path: ':id/:tab?',
                element: <ApplicationSheet />,
                handle: { ownBar: true } satisfies RouteHandle,
              },
            ],
          },
          {
            path: JOBS,
            element: <JobsPage />,
            children: [
              { index: true, element: <NoJobOpen /> },
              { path: ':id', element: <JobSheet />, handle: { ownBar: true } satisfies RouteHandle },
            ],
          },
          {
            path: TRACKER,
            element: <TrackerPage />,
            children: [
              { index: true, element: <NoTrackedJobOpen /> },
              { path: 'new', element: <AddJob /> },
              {
                path: ':id',
                element: <TrackedJobSheet />,
                handle: { ownBar: true } satisfies RouteHandle,
              },
            ],
          },
          { path: PROFILE, element: <ProfilePage /> },
          { path: COMPARE, element: <ComparePage /> },
          { path: AGENT, element: <AgentPage /> },
          { path: MEMORY, element: <MemoryPage /> },
          { path: '/status', element: <Navigate to={AGENT} replace /> },
          { path: '*', element: <NotFoundState /> },
        ],
      },
    ],
  },
]
