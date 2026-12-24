import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Outlet, useMatch, useParams } from 'react-router'
import { trackerQuery } from '@/api/tracker'
import { SplitPage } from '@/components/split'
import { ErrorState, LoadingState, NoProfile } from '@/components/states'
import { useDocumentTitle } from '@/lib/hooks'
import { groupOf, TRACKER } from '@/tracker/jobs'
import { HowJobsGetHere, TrackerList } from '@/tracker/list'

export function TrackerPage() {
  const open = useMatch(`${TRACKER}/:id`) !== null
  const id = Number(useParams().id)
  const tracker = useQuery(trackerQuery)
  // Here, because on a phone the list goes away while a job is open.
  const [asked, setAsked] = useState(false)
  const chosen = tracker.data?.find((job) => job.job_id === id)
  return (
    <SplitPage
      list={
        <>
          {!open && <TrackerTitle />}
          <TrackerList
            jobs={tracker.data}
            showClosed={asked || (chosen !== undefined && groupOf(chosen) === 'closed')}
            onShowClosed={setAsked}
          >
            {!tracker.isError ? (
              <LoadingState label="Loading the tracker" />
            ) : tracker.error.status === 404 ? (
              <NoProfile>What happens with your applications is kept with your profile.</NoProfile>
            ) : (
              <ErrorState
                error={tracker.error}
                retrying={tracker.isFetching}
                onRetry={() => {
                  void tracker.refetch()
                }}
              />
            )}
          </TrackerList>
        </>
      }
      listClass="desk:w-tracker"
      open={open}
    >
      <Outlet />
    </SplitPage>
  )
}

/** An open job names the page itself. */
function TrackerTitle() {
  useDocumentTitle('Tracker')
  return null
}

/** The place of the sheet while no job is open. */
export function NoTrackedJobOpen() {
  const { data } = useQuery(trackerQuery)
  if (!data) return null
  return (
    <div className="p-5 md:p-8">
      {data.some(groupOf) ? (
        <p className="text-muted-foreground">Choose a job to see what happened, or to log what did.</p>
      ) : (
        <HowJobsGetHere />
      )}
    </div>
  )
}
