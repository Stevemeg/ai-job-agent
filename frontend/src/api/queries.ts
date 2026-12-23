import { queryOptions } from '@tanstack/react-query'
import { client, unwrap } from './client'
import { requestFor } from './query-client'
import type { components } from './schema'

export type Overview = components['schemas']['Overview']

export const overviewQuery = queryOptions({
  queryKey: ['overview'],
  queryFn: (context) => unwrap(client.GET('/v1/overview', requestFor(context))),
  meta: { refreshOn: ['task', 'application'] },
})
