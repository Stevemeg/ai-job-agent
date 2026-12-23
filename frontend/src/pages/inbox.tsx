import { useQuery } from '@tanstack/react-query'
import { Outlet, useMatch } from 'react-router'
import { inboxQuery } from '@/api/applications'
import { ErrorState, LoadingState } from '@/components/states'
import { QueueList } from '@/inbox/queue'
import { INBOX } from '@/inbox/tabs'
import { useDocumentTitle, useIsDesk } from '@/lib/hooks'

/** The queue and the sheet: side by side on the desk, else one or the other. */
export function InboxPage() {
  const desk = useIsDesk()
  const open = useMatch(`${INBOX}/:id/*`) !== null
  return (
    <div className="desk:flex">
      {(desk || !open) && (
        <div className="px-2 py-6 desk:h-dvh desk:w-queue desk:shrink-0 desk:overflow-y-auto">
          <InboxQueue open={open} />
        </div>
      )}
      {(desk || open) && (
        <div className="min-w-0 flex-1 bg-card">
          <Outlet />
        </div>
      )}
    </div>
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
