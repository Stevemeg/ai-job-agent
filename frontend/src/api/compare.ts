/** The profile next to the jobs. Worked out by the server from the profile as
 * it is now, for each request: nothing is stored, so nothing is announced. */
import { queryOptions } from '@tanstack/react-query'
import { client, unwrap } from './client'
import { requestFor } from './query-client'
import type { components } from './schema'

type Schemas = components['schemas']
export type Health = Schemas['HealthResponse']
export type SkillGap = Schemas['SkillGap']
export type CareerFit = Schemas['CareerFit']
export type Suggestion = Schemas['Suggestion']

export const COMPARE_KEY = 'compare'

export const healthQuery = queryOptions({
  queryKey: [COMPARE_KEY, 'health'],
  queryFn: (context) => unwrap(client.GET('/v1/profile/health', requestFor(context))),
})

export const gapsQuery = queryOptions({
  queryKey: [COMPARE_KEY, 'gaps'],
  queryFn: (context) => unwrap(client.GET('/v1/profile/gaps', requestFor(context))),
})

export const careersQuery = queryOptions({
  queryKey: [COMPARE_KEY, 'careers'],
  queryFn: (context) => unwrap(client.GET('/v1/profile/careers', requestFor(context))),
})

export const suggestionsQuery = queryOptions({
  queryKey: [COMPARE_KEY, 'suggestions'],
  queryFn: (context) => unwrap(client.GET('/v1/profile/suggestions', requestFor(context))),
})
