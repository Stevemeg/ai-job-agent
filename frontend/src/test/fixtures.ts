import type { Overview } from '@/api/queries'

export function overview(changes: Partial<Overview> = {}): Overview {
  return {
    awaiting_approval: 2,
    waiting_for_you: 2,
    applications: { awaiting_approval: 2, declined: 1 },
    last_agent_run: { state: 'idle', attempts: 0, detail: '' },
    last_scan: {
      state: 'done',
      attempts: 1,
      detail: '',
      created_at: '2026-12-23T07:00:00Z',
      finished_at: '2026-12-23T07:04:00Z',
      result: {
        inserted: 41,
        updated: 7,
        changed: 7,
        skipped_unchanged: 900,
        scored: 48,
        sources_ok: 30,
        sources_failed: [{ source: 'greenhouse', slug: 'acme', error: 'HTTP 404' }],
        duration_s: 212.5,
        formula_version: 'v2',
      },
    },
    queue: { ok: true, due: 0, running: 0, lag_s: 0 },
    ranking: { state: 'current', ranked_at: '2026-12-23T07:10:00Z' },
    scheduler: { ok: true, leader: 'host-1' },
    token_budget: { ok: true, budget: 1000000, used_today: 1234, exhausted: false },
    worker: { ok: true, alive: 1 },
    ...changes,
  }
}

type RunResult = NonNullable<Overview['last_agent_run']['result']>

export const dispatched = (count: number): NonNullable<RunResult['dispatched']> =>
  Array.from({ length: count }, (_, i) => ({
    application_id: i + 1,
    job_id: i + 101,
    task_id: i + 201,
    match_score: 40 - i,
    title: 'Data Analyst',
    company: 'northwind',
  }))

/** From 937 jobs to 5 drafts. */
export function agentResult(changes: Partial<RunResult> = {}): RunResult {
  return {
    formula_version: 'v2',
    trigger: 'scan',
    triaged: 5,
    considered: 937,
    over_cap: 13,
    excluded: { location: 911, title: 6, memory: 2 },
    settings: {
      min_score: 20,
      max_drafts_per_run: 5,
      exclude_title_words: ['senior', 'staff'],
    },
    dispatched: dispatched(5),
    skipped_existing: 0,
    ...changes,
  }
}
