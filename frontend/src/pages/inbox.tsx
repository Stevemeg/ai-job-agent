import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { Outlet, useMatch } from 'react-router'
import { failedDecisionsQuery, followUpsQuery, inboxQuery } from '@/api/applications'
import { SplitPage } from '@/components/split'
import { ErrorState, LoadingState } from '@/components/states'
import { QueueList } from '@/inbox/queue'
import { INBOX } from '@/inbox/tabs'
import { useDocumentTitle } from '@/lib/hooks'

export function InboxPage() {
  const open = useMatch(`${INBOX}/:id/*`) !== null
  return (
    <SplitPage list={<InboxQueue open={open} />} listClass="desk:w-queue" open={open}>
      <Outlet />
    </SplitPage>
  )
}

function InboxQueue({ open }: { open: boolean }) {
  const inbox = useQuery(inboxQuery)
  // Without these two the rest is still there.
  const followUps = useQuery(followUpsQuery).data
  const failed = useQuery(failedDecisionsQuery).data
  const shown = useMemo(
    () =>
      inbox.data && {
        applications: inbox.data,
        followUps: followUps ?? [],
        failed: failed ?? [],
      },
    [inbox.data, followUps, failed],
  )
  return (
    <>
      {!open && <InboxTitle />}
      <QueueList inbox={shown}>
        {inbox.isError ? (
          <ErrorState
            error={inbox.error}
            retrying={inbox.isFetching}
            onRetry={() => {
              void inbox.refetch()
            }}
          />
        ) : (
          <LoadingState label="Loading the inbox" />
        )}
      </QueueList>
    </>
  )
}

/** An open application names the page itself. */
function InboxTitle() {
  useDocumentTitle('Inbox')
  return null
}
