import { useQuery } from '@tanstack/react-query'
import { Outlet, useMatch } from 'react-router'
import { inboxQuery } from '@/api/applications'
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
  return (
    <>
      {!open && <InboxTitle />}
      <QueueList applications={inbox.data}>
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
