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
