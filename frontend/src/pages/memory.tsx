import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { memoriesQuery, type Memory } from '@/api/memory'
import { TellIt } from '@/agent/memory/add'
import { editId, MemoryRow, valueId } from '@/agent/memory/row'
import { sentenceOf } from '@/agent/memory/words'
import { AGENT_TABS } from '@/agent/tabs'
import { PageHeader } from '@/components/page-header'
import { ListChanged } from '@/components/split'
import { ErrorState, LoadingState, NoProfile } from '@/components/states'
import { useDocumentTitle, useFocusLater } from '@/lib/hooks'
import { useInUse, useSteady } from '@/lib/steady'

export function MemoryPage() {
  useDocumentTitle('What it learned')
  const query = useQuery(memoriesQuery)
  return (
    <div className="flex min-h-dvh flex-col bg-card">
      <PageHeader
        title="Agent"
        about="This decides which jobs are drafted, and in what order. It never changes a match score."
        tabs={AGENT_TABS}
      />
      <div className="flex max-w-page flex-col gap-8 px-5 py-6 md:px-8">
        {query.data ? (
          <Memories latest={query.data} />
        ) : query.isPending ? (
          <LoadingState label="Loading what it learned" />
        ) : query.error.status === 404 ? (
          <NoProfile>What it learns is kept with your profile.</NoProfile>
        ) : (
          <ErrorState
            error={query.error}
            retrying={query.isFetching}
            onRetry={() => {
              void query.refetch()
            }}
          />
        )}
      </div>
    </div>
  )
}

const GROUPS = [
  { provenance: 'stated', title: 'You told it' },
  { provenance: 'learned', title: 'It learned from your decisions' },
]

const layoutOf = (memories: Memory[]): string =>
  JSON.stringify(memories.map(({ id, provenance }) => [id, provenance]))

const SAID = 'memory-said'

function Memories({ latest }: { latest: Memory[] }) {
  const list = useRef<HTMLDivElement>(null)
  const { shown = latest, changed, letGo } = useSteady(latest, layoutOf, useInUse(list))
  const [editing, setEditing] = useState<Memory[]>([])
  const [said, setSaid] = useState('')
  const focus = useFocusLater()
  // What is being edited stays, also if learning has taken it away meanwhile.
  const all = [...shown, ...editing.filter((it) => !shown.some(({ id }) => id === it.id))]
  const edit = (memory: Memory, open: boolean) => {
    const others = editing.filter(({ id }) => id !== memory.id)
    setEditing(open ? [...others, memory] : others)
    focus(open ? valueId(memory.id) : editId(memory.id))
  }
  const done = (what: string) => {
    letGo()
    setSaid(what)
    // The button that was pressed may be gone.
    focus(SAID)
  }
  return (
    <>
      <TellIt
        onAdded={(memory) => {
          letGo()
          setSaid(`Added: ${sentenceOf(memory)}.`)
        }}
      />
      <p id={SAID} role="status" tabIndex={-1} className="font-medium empty:hidden">
        {said}
      </p>
      <div ref={list} className="flex flex-col gap-8">
        {changed && <ListChanged changed onShow={letGo} />}
        {all.length === 0 && (
          <div className="max-w-prose">
            <h2 className="text-lg leading-tight font-semibold">Nothing yet</h2>
            <p className="mt-1">
              It learns from what you approve and decline. If you decline several drafts of one
              company and approve none, for example, it stops drafting for that company. You can also
              tell it something right away.
            </p>
          </div>
        )}
        {GROUPS.map(({ provenance, title }) => {
          const memories = all.filter((memory) => memory.provenance === provenance)
          if (memories.length === 0) return null
          return (
            <section key={provenance} aria-label={title}>
              <h2 className="text-lg leading-tight font-semibold">{title}</h2>
              <ul className="mt-3 divide-y border-y">
                {memories.map((memory) => {
                  const edited = editing.find(({ id }) => id === memory.id)
                  return (
                    <MemoryRow
                      key={memory.id}
                      memory={edited ?? memory}
                      editing={edited !== undefined}
                      onEdit={(open) => {
                        edit(memory, open)
                      }}
                      onDone={done}
                    />
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
      <p className="max-w-prose text-muted-foreground">
        Something you told it always wins over something it learned. If you switch something off, it
        stays off. If you delete something it learned, the same decisions can teach it again.
      </p>
    </>
  )
}
