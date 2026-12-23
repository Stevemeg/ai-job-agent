/** A synthetic profile, and an API that keeps it. */
import { http, HttpResponse } from 'msw'
import type { ParseConfidence, Profile } from '@/api/profile'
import { api, problem, server } from './server'

export const asha = (changes: Partial<Profile> = {}): Profile => ({
  name: 'Asha Example',
  email: 'asha@example.com',
  phone: '',
  linkedin: null,
  github: null,
  education: [
    { college: 'Example College', degree: 'B.E. Computer Science', cgpa: '8.1', years: '2022–2026' },
  ],
  experience: [],
  projects: [
    { title: 'Clinic Notes', duration: '2026', description: ' • Hybrid search • Cited sources' },
  ],
  skills: [
    { skill: 'Python', category: 'Languages', domain: 'General' },
    { skill: 'FAISS', category: 'Other', domain: 'AI' },
  ],
  ...changes,
})

export const SURE: ParseConfidence = {
  overall: 100,
  sections: { Contact: { confidence: 100, warnings: [] } },
}

export function playProfile(start: Profile | null = asha()) {
  let profile: Profile | null = start
  let confidence = SURE
  const saved: Profile[] = []
  /** The version that each save named. */
  const versions: (string | null)[] = []
  const etag = () => ({ headers: { ETag: `"${JSON.stringify(profile).length}-${changes}"` } })
  let changes = 0
  let uploads = 0
  let rankings = 0
  server.use(
    http.get(api('/v1/profile'), () =>
      profile ? HttpResponse.json(profile, etag()) : problem(404, 'No profile found.'),
    ),
    http.put(api('/v1/profile'), async ({ request }) => {
      const version = request.headers.get('If-Match')
      versions.push(version)
      if (version !== etag().headers.ETag) {
        return problem(412, 'The profile was changed since you read it.')
      }
      profile = (await request.json()) as Profile
      changes += 1
      saved.push(profile)
      return HttpResponse.json(profile, etag())
    }),
    http.post(api('/v1/resumes'), () => {
      uploads += 1
      profile = asha({ skills: [{ skill: 'Rust', category: 'Other', domain: 'General' }] })
      changes += 1
      return HttpResponse.json({ profile, parse_confidence: confidence }, etag())
    }),
    http.post(api('/v1/rankings'), () => {
      rankings += 1
      return HttpResponse.json({ state: 'running', detail: '', ranked_count: 0 }, { status: 202 })
    }),
    http.get(api('/v1/rankings/status'), () =>
      HttpResponse.json({ state: 'done', detail: '', ranked_count: 3 }),
    ),
  )
  return {
    saved,
    versions,
    uploads: () => uploads,
    rankings: () => rankings,
    /** Somebody else saved this. */
    set: (next: Profile) => {
      profile = next
      changes += 1
    },
    setConfidence: (next: ParseConfidence) => {
      confidence = next
    },
  }
}
