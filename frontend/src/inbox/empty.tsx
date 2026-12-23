import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { useState } from 'react'
import { Link, Navigate } from 'react-router'
import { inboxQuery } from '@/api/applications'
import { useFocusOnArrival } from '@/components/split'
import { buttonVariants } from '@/components/ui/button'
import { JOBS } from '@/jobs/filters'
import { groupQueue } from './groups'
import { tabPath } from './tabs'

/** The place of the sheet while no application is open. On the desk the first
 * one that waits opens by itself, but only when the page is opened: what
 * arrives later must not take the page away from someone who is on it. */
export function EmptyInbox() {
  const { data } = useQuery(inboxQuery)
  const [looked, setLooked] = useState(false)
  const first = data && groupQueue(data).waiting[0]
  if (!data) return null
  if (first && !looked) return <Navigate to={tabPath(first.id, 'letter')} replace />
  if (!looked) setLooked(true)
  return (
    <div className="p-5 md:p-8">
      {first ? <p>Choose an application from the list.</p> : <NothingWaiting />}
    </div>
  )
}

export function NothingWaiting() {
  const title = useFocusOnArrival<HTMLHeadingElement>()
  return (
    <div className="max-w-prose">
      <h2 ref={title} tabIndex={-1} className="text-lg leading-tight font-semibold">
        Nothing is waiting for you
      </h2>
      <p className="mt-1">
        New drafts arrive after the next scan. You can also pick a job yourself.
      </p>
      <Link to={JOBS} className={cn('mt-4', buttonVariants({ variant: 'outline' }))}>
        Browse jobs
      </Link>
    </div>
  )
}
