import { Outlet, useLocation, useMatch, useSearchParams } from 'react-router'
import { SplitPage } from '@/components/split'
import { JOBS, readFilters } from '@/jobs/filters'
import { JobList } from '@/jobs/list'
import { useDocumentTitle } from '@/lib/hooks'

export function JobsPage() {
  const open = useMatch(`${JOBS}/:id`) !== null
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  return (
    <SplitPage
      list={
        <>
          {!open && <JobsTitle />}
          <JobList filters={readFilters(params)} path={pathname} />
        </>
      }
      listClass="desk:w-100"
      open={open}
    >
      <Outlet />
    </SplitPage>
  )
}

/** An open job names the page itself. */
function JobsTitle() {
  useDocumentTitle('Jobs')
  return null
}

export function NoJobOpen() {
  return (
    <p className="p-5 text-muted-foreground md:p-8">
      Choose a job to see why it scored what it did.
    </p>
  )
}
