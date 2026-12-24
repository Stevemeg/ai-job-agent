/** Synthetic jobs, and an API that finds them. */
import { http, HttpResponse } from 'msw'
import type { JobDetail, RankingInfo } from '@/api/jobs'
import { api, problem, server } from './server'

export const job = (changes: Partial<JobDetail> = {}): JobDetail => ({
  id: 101,
  title: 'GenAI Developer',
  company: 'lantern-learning',
  company_display: 'Lantern Learning',
  location: 'Chennai',
  seniority: null,
  apply_link: 'https://jobs.example/101',
  first_seen_at: '2026-01-05T08:00:00Z',
  last_seen_at: new Date().toISOString(),
  location_eligible: true,
  match_score: 28.1,
  score_breakdown: { skill_overlap: 0.2, semantic: 0.37, role: 0.3, seniority: 0.3 },
  strong_matches: ['Python'],
  likely_matches: [],
  missing_skills: ['Docker'],
  application_id: null,
  application_status: null,
  passed: true,
  scored_at: '2026-12-23T08:00:00Z',
  score_is_current: true,
  description: 'You will build study tools.\n\nNew graduates are welcome.',
  tags: [],
  postings: [],
  ...changes,
})

/** `count` jobs, best score first. */
export const manyJobs = (count: number): JobDetail[] =>
  Array.from({ length: count }, (_, i) =>
    job({ id: i + 1, title: `Job ${i + 1}`, match_score: 60 - i }),
  )

/** Answers for these jobs, and remembers how it was asked for a list. */
export function playJobs(...jobs: JobDetail[]) {
  let ranking: RankingInfo = { state: 'current', ranked_at: '2026-12-23T08:00:00Z' }
  let status = { state: 'done', detail: '', ranked_count: jobs.length }
  const lists: string[] = []
  const started: number[] = []
  let ranked = 0
  let known = jobs

  server.use(
    http.get(api('/v1/jobs'), ({ request }) => {
      const query = new URL(request.url).searchParams
      const limit = Number(query.get('limit') ?? 50)
      const offset = Number(query.get('offset') ?? 0)
      if (limit > 1) lists.push(query.toString())
      const words = (query.get('q') ?? '').toLowerCase().split(' ')
      const found = known.filter(
        (it) =>
          (it.match_score ?? 0) >= Number(query.get('min_score') ?? 0) &&
          words.every((word) => it.title.toLowerCase().includes(word)) &&
          (query.get('application_state') !== 'none' || it.application_id === null),
      )
      const none = ranking.state === 'none'
      return HttpResponse.json({
        items: none ? [] : found.slice(offset, offset + limit),
        total: none ? 0 : found.length,
        ranking,
      })
    }),
    http.get(api('/v1/jobs/:id'), ({ params }) => {
      const found = known.find(({ id }) => id === Number(params.id))
      return found ? HttpResponse.json(found) : problem(404, 'No such job.')
    }),
    http.post(api('/v1/jobs/:id/application'), ({ params }) => {
      const job_id = Number(params.id)
      started.push(job_id)
      known = known.map((it) =>
        it.id === job_id ? { ...it, application_id: 7, application_status: 'queued' } : it,
      )
      return HttpResponse.json(
        { application_id: 7, task_id: 1, job_id, match_score: 28.1 },
        { status: 202 },
      )
    }),
    http.get(api('/v1/rankings/status'), () => HttpResponse.json(status)),
    http.post(api('/v1/rankings'), () => {
      ranked += 1
      status = { ...status, state: 'running' }
      return HttpResponse.json(status, { status: 202 })
    }),
  )
  return {
    /** The queries of the lists that were asked for. */
    lists,
    /** The jobs a draft was started for. */
    started,
    rankings: () => ranked,
    setRanking: (state: RankingInfo['state']) => {
      ranking = { ...ranking, state }
    },
    setStatus: (state: string, detail = '') => {
      status = { ...status, state, detail }
    },
    setJobs: (...next: JobDetail[]) => {
      known = next
    },
  }
}
