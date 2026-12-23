/** The profile that every claim is checked against. */
import { queryOptions, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { client, sendForm, unwrap } from './client'
import { COMPARE_KEY } from './compare'
import { ApiError } from './errors'
import { rankingStatusQuery } from './jobs'
import { overviewQuery } from './queries'
import { requestFor } from './query-client'
import type { components } from './schema'

type Schemas = components['schemas']
export type Profile = Schemas['Profile']
export type Education = Schemas['Education']
export type Experience = Schemas['Experience']
export type Project = Schemas['Project']
export type Skill = Schemas['Skill']
export type ParseConfidence = Schemas['ParseConfidence']

/** With the version that a save of it names (If-Match). */
export interface StoredProfile {
  profile: Profile
  version: string | undefined
}

const versionOf = ({ headers }: Response) => headers.get('ETag') ?? undefined

async function withVersion(
  call: Promise<{ data?: Profile; response: Response }>,
): Promise<StoredProfile> {
  let version: string | undefined
  const profile = await unwrap(
    call.then((answer) => {
      version = versionOf(answer.response)
      return answer
    }),
  )
  return { profile, version }
}

export const profileQuery = queryOptions({
  queryKey: ['profile'],
  queryFn: (context) => withVersion(client.GET('/v1/profile', requestFor(context))),
})

/** The scores may be for the old one now. That is all: ranking again is up to
 * the user (RankingBar). */
function profileChanged(queries: QueryClient, stored: StoredProfile) {
  queries.setQueryData(profileQuery.queryKey, stored)
  const keys = [['jobs'], [COMPARE_KEY], overviewQuery.queryKey, rankingStatusQuery.queryKey]
  for (const queryKey of keys) {
    void queries.invalidateQueries({ queryKey })
  }
}

export function useSaveProfile() {
  const queries = useQueryClient()
  const mutationKey = ['save-profile']
  const mutation = useMutation({
    mutationKey,
    mutationFn: ({ profile, version }: StoredProfile) =>
      withVersion(
        client.PUT('/v1/profile', {
          body: profile,
          params: { header: { 'if-match': version } },
        }),
      ),
    onSuccess: (stored) => {
      profileChanged(queries, stored)
    },
    // 412: somebody else saved it. The page shows what is there now, together
    // with the end of this save.
    onError: (error) =>
      error.status === 412 ? queries.invalidateQueries({ queryKey: profileQuery.queryKey }) : undefined,
  })
  return {
    ...mutation,
    run: (stored: StoredProfile, options?: Parameters<typeof mutation.mutate>[1]) => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate(stored, options)
    },
  }
}

const MB = 1024 * 1024
export const MAX_RESUME_MB = 10

/** What the server would refuse after all of it was sent. */
function refuse(file: File): ApiError | undefined {
  if (!file.name.toLowerCase().endsWith('.pdf')) {
    return new ApiError({ status: 422, title: '', detail: 'Only PDF resumes are supported.' })
  }
  if (file.size > MAX_RESUME_MB * MB) {
    return new ApiError({
      status: 413,
      title: '',
      detail: `It has ${(file.size / MB).toFixed(1)} MB. A resume can have up to ${MAX_RESUME_MB} MB.`,
    })
  }
  return undefined
}

export function useUploadResume() {
  const queries = useQueryClient()
  /** Between 0 and 1. All of it was sent: the server reads it now. */
  const [sent, setSent] = useState(0)
  const mutation = useMutation({
    mutationFn: async (file: File) => {
      const refused = refuse(file)
      if (refused) throw refused
      setSent(0)
      const form = new FormData()
      form.set('file', file)
      const response = await sendForm('/v1/resumes', form, setSent)
      const parsed = (await response.json()) as Schemas['ParseResult']
      return { ...parsed, version: versionOf(response) }
    },
    onSuccess: ({ profile, version }) => {
      profileChanged(queries, { profile, version })
    },
  })
  return { ...mutation, sent }
}
