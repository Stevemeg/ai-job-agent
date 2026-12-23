import { queryOptions } from '@tanstack/react-query'
import { client, unwrap } from './client'
import type { components } from './schema'

export type Overview = components['schemas']['Overview']

export const overviewQuery = queryOptions({
  queryKey: ['overview'],
  queryFn: ({ signal }) => unwrap(client.GET('/v1/overview', { signal })),
  meta: { refreshOn: ['task', 'application'] },
})
