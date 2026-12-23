/** What the agent remembers about your preferences. */
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { client, unwrap } from './client'
import { requestFor } from './query-client'
import type { components } from './schema'

type Schemas = components['schemas']
export type Memory = Schemas['MemoryRecord']
export type MemoryKind = Schemas['MemoryCreate']['kind']

const MEMORIES = 'memories'

export const memoriesQuery = queryOptions({
  queryKey: [MEMORIES],
  queryFn: (context) => unwrap(client.GET('/v1/memories', requestFor(context))),
  meta: { refreshOn: ['memory'] },
})

/** One change at a time. It is on the page before `onSuccess` is called. */
function useMemoryChange<Input, Output>(change: (input: Input) => Promise<Output>) {
  const queries = useQueryClient()
  const mutationKey = [MEMORIES, 'change']
  const mutation = useMutation({
    mutationKey,
    mutationFn: change,
    onSettled: () => queries.invalidateQueries({ queryKey: [MEMORIES] }),
  })
  return {
    ...mutation,
    run: (input: Input, options?: Parameters<typeof mutation.mutate>[1]) => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate(input, options)
    },
  }
}

export const useAddMemory = () =>
  useMemoryChange((body: Schemas['MemoryCreate']) => unwrap(client.POST('/v1/memories', { body })))

export const useEditMemory = (id: number) =>
  useMemoryChange((body: Schemas['MemoryUpdate']) =>
    unwrap(client.PATCH('/v1/memories/{memory_id}', { params: { path: { memory_id: id } }, body })),
  )

export const useDeleteMemory = (id: number) =>
  useMemoryChange(() =>
    unwrap(client.DELETE('/v1/memories/{memory_id}', { params: { path: { memory_id: id } } })),
  )
