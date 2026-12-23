/** The profile that every claim is checked against. */
import { queryOptions, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { client, sendForm, unwrap } from './client'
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

export const profileQuery = queryOptions({
  queryKey: ['profile'],
  queryFn: (context) => unwrap(client.GET('/v1/profile', requestFor(context))),
})

/** The scores may be for the old one now. That is all: ranking again is up to
 * the user (RankingBar). */
function profileChanged(queries: QueryClient, profile: Profile) {
  queries.setQueryData(profileQuery.queryKey, profile)
  for (const queryKey of [['jobs'], overviewQuery.queryKey, rankingStatusQuery.queryKey]) {
    void queries.invalidateQueries({ queryKey })
  }
}

export function useSaveProfile() {
  const queries = useQueryClient()
  const mutationKey = ['save-profile']
  const mutation = useMutation({
    mutationKey,
    mutationFn: (profile: Profile) => unwrap(client.PUT('/v1/profile', { body: profile })),
    onSuccess: (profile) => {
      profileChanged(queries, profile)
    },
  })
  return {
    ...mutation,
    run: (profile: Profile, options?: Parameters<typeof mutation.mutate>[1]) => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate(profile, options)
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
      return (await response.json()) as Schemas['ParseResult']
    },
    onSuccess: ({ profile }) => {
      profileChanged(queries, profile)
    },
  })
  return { ...mutation, sent }
}
