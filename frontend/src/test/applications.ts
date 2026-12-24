/** Synthetic applications, and an API that keeps and changes them. */
import { http, HttpResponse } from 'msw'
import type {
  Application,
  ApplicationDetail,
  Claim,
  DecisionRequest,
  LastDecision,
  OpenPoint,
} from '@/api/applications'
import { overview } from './fixtures'
import { api, problem, server } from './server'

export const claim = (id: string, text: string, changes: Partial<Claim> = {}): Claim => ({
  id,
  claim: text,
  category: 'skill',
  label: 'SUPPORTED',
  model_label: 'SUPPORTED',
  evidence_quote: `Evidence for ${text}`,
  reason: '',
  ...changes,
})

export const point = (changes: Partial<OpenPoint> = {}): OpenPoint => ({
  kind: 'flag',
  document: 'cover_letter',
  text: 'Kubernetes',
  paragraph: 1,
  ...changes,
})

export const PARAGRAPHS = [
  'I built a retrieval service with Python and Kubernetes. It answers 40,000 questions a day.',
  'At Example Labs I led a team of nine people. Your Orbit platform is close to my work.',
]

export function detail(changes: Partial<ApplicationDetail> = {}): ApplicationDetail {
  const points = changes.points ?? [
    point(),
    point({ kind: 'claim', text: 'Led a team of nine people', paragraph: 2 }),
    point({ kind: 'posting_name', text: 'Orbit', paragraph: 2 }),
  ]
  return {
    id: 1,
    job_id: 101,
    title: 'Machine Learning Engineer',
    company: 'northwind',
    company_display: 'Northwind',
    location: 'Berlin',
    apply_link: 'https://jobs.example/101',
    match_score: 35.6,
    status: 'awaiting_approval',
    version: 1,
    error: null,
    needs_review: false,
    follow_up_due: false,
    follow_up_days: 7,
    created_at: '2026-12-23T08:00:00Z',
    updated_at: '2026-12-23T08:05:00Z',
    applied_at: null,
    last_decision: null,
    open_points: points.length,
    points,
    cache_key: 'key',
    profile_hash: 'hash',
    thread_id: 'thread-1',
    actions: [],
    approvals: [],
    artifacts: ['resume_docx', 'cover_letter_docx'].map((kind) => ({
      kind,
      filename: `${kind}.docx`,
      version: 1,
      sha256: 'abc',
      size_bytes: 1000,
      created_at: '2026-12-23T08:05:00Z',
      download_url: `/v1/applications/${changes.id ?? 1}/files/${kind}`,
    })),
    match: {
      score_breakdown: { skill_overlap: 0.2, semantic: 0.5, role: 0.5, seniority: 0.26 },
      explanation: { strong_matches: ['Python'], likely_matches: ['Docker'], missing_skills: ['Go'] },
    },
    documents: {
      cover_letter_paragraphs: PARAGRAPHS,
      resume_projects: [
        { title: 'Search Service', bullets: ['Built search with Python', 'Cut latency by 30%'] },
        { title: 'Data Pipeline', bullets: ['Moved data with Airflow'] },
      ],
      skills: ['Python', 'Docker'],
      claims: {
        cover_letter: [
          claim('p1', 'Built a retrieval service'),
          claim('p2', 'Led a team of nine people', { label: 'UNSUPPORTED' }),
        ],
        resume: [claim('r1.b1', 'Built search with Python')],
      },
    },
    validator: {
      cover_letter: { ok: true, paragraphs: [] },
      resume: {
        ok: true,
        projects: [
          { project: 'Search Service', ok: true, flagged: [] },
          { project: 'Data Pipeline', ok: false, flagged: ['Spark'] },
        ],
      },
    },
    ...changes,
  }
}

export const decision = (changes: Partial<LastDecision> = {}): LastDecision => ({
  decision: 'approve',
  version: 1,
  state: 'applying',
  source: 'user',
  decided_at: new Date().toISOString(),
  ...changes,
})

/** Answers for these applications, and remembers what was asked of it. */
export function playApplications(...applications: ApplicationDetail[]) {
  const store = new Map(applications.map((application) => [application.id, application]))
  const requests: { path: string; body: unknown }[] = []
  const get = (id: unknown) => store.get(Number(id))
  const list = (): Application[] => [...store.values()]
  let worker = { ok: true, alive: 1 }

  const change = (id: number, changes: Partial<ApplicationDetail>) => {
    const old = store.get(id)
    if (!old) throw new Error(`there is no application ${id}`)
    store.set(id, { ...old, ...changes })
  }

  server.use(
    http.get(api('/v1/overview'), () =>
      HttpResponse.json(
        overview({
          worker,
          waiting_for_you: list().filter(({ status }) => status === 'awaiting_approval').length,
        }),
      ),
    ),
    http.get(api('/v1/applications'), () => HttpResponse.json(list())),
    http.get(api('/v1/applications/:id'), ({ params }) => {
      const found = get(params.id)
      return found ? HttpResponse.json(found) : problem(404, 'There is no such application.')
    }),
    http.post(api('/v1/applications/:id/decision'), async ({ params, request }) => {
      const body = (await request.json()) as DecisionRequest
      requests.push({ path: new URL(request.url).pathname, body })
      const id = Number(params.id)
      const found = get(id)
      if (!found) return problem(404, 'There is no such application.')
      if (found.version !== body.version || found.status !== 'awaiting_approval') {
        return problem(409, 'The application has changed.')
      }
      const made = decision({ decision: body.action, version: body.version })
      change(id, {
        last_decision: made,
        approvals: [
          {
            id: 1,
            decision: body.action,
            source: 'user',
            application_version: body.version,
            decided_at: made.decided_at,
            reason: body.reason ?? null,
            edits: body.edits ?? null,
          },
        ],
      })
      return HttpResponse.json(
        {
          application_id: id,
          approval_id: 1,
          decision: body.action,
          source: 'user',
          task_id: 1,
          version: body.version,
        },
        { status: 202 },
      )
    }),
  )
  return {
    requests,
    change,
    stopWorker: () => {
      worker = { ok: false, alive: 0 }
    },
  }
}
