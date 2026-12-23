/** Synthetic memories, and an API that keeps them. */
import { http, HttpResponse } from 'msw'
import type { Memory } from '@/api/memory'
import { api, problem, server } from './server'

export const memory = (changes: Partial<Memory> = {}): Memory => ({
  id: 1,
  kind: 'company_avoid',
  value: 'marramfoods',
  display_value: 'Marram Foods',
  provenance: 'stated',
  evidence: {},
  weight: 2,
  active: true,
  created_at: '2026-12-12T08:00:00Z',
  updated_at: '2026-12-12T08:00:00Z',
  ...changes,
})

/** A decision behind a learned one, as the server writes it down. */
export const because = (id: number, changes: Record<string, unknown> = {}) => ({
  approval_id: id,
  application_id: id,
  job_id: id + 100,
  event_id: id,
  company: 'marramfoods',
  company_display: 'Marram Foods',
  title: `Data Analyst ${id}`,
  location: 'Pune',
  reason: null,
  decided_at: '2026-12-10T08:00:00Z',
  ...changes,
})

export const learned = (changes: Partial<Memory> = {}): Memory =>
  memory({
    id: 2,
    provenance: 'learned',
    evidence: {
      rule: 'declined 2 times (>= 2), never approved',
      declined: [because(7, { reason: 'too <b>far</b>' }), because(8)],
      approved: [],
    },
    ...changes,
  })

interface Asked {
  method: string
  id: number | undefined
  body: unknown
}

export function playMemories(...start: Memory[]) {
  let list = start
  let next = 100
  let clock = Date.parse('2026-12-20T08:00:00Z')
  const requests: Asked[] = []
  const now = () => new Date((clock += 1000)).toISOString()
  const idOf = (params: { id?: string | readonly string[] }) => Number(params.id)
  server.use(
    http.get(api('/v1/memories'), () => HttpResponse.json(list)),
    http.post(api('/v1/memories'), async ({ request }) => {
      const body = (await request.json()) as Pick<Memory, 'kind' | 'value'> & { weight?: number }
      requests.push({ method: 'POST', id: undefined, body })
      if (list.some((it) => it.kind === body.kind && it.value === body.value)) {
        return problem(409, 'You already have a company_avoid memory (#1); edit it instead.')
      }
      const made = memory({ id: next++, weight: 2, ...body, display_value: body.value })
      list = [...list, made]
      return HttpResponse.json(made, { status: 201 })
    }),
    http.patch(api('/v1/memories/:id'), async ({ params, request }) => {
      const id = idOf(params)
      const body = (await request.json()) as Partial<Memory>
      requests.push({ method: 'PATCH', id, body })
      const old = list.find((it) => it.id === id)
      if (!old) return problem(404, `No memory ${id}.`)
      const edited = body.value !== undefined || body.weight !== undefined
      const changed: Memory = {
        ...old,
        ...body,
        display_value: body.value ?? old.display_value ?? old.value,
        provenance: edited ? 'stated' : old.provenance,
        updated_at: now(),
      }
      list = list.map((it) => (it.id === id ? changed : it))
      return HttpResponse.json(changed)
    }),
    http.delete(api('/v1/memories/:id'), ({ params }) => {
      const id = idOf(params)
      requests.push({ method: 'DELETE', id, body: undefined })
      list = list.filter((it) => it.id !== id)
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return {
    requests,
    change: (...now: Memory[]) => {
      list = now
    },
  }
}
