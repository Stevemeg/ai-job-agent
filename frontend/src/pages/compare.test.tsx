import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'
import type { CareerFit, Health, SkillGap, Suggestion } from '@/api/compare'
import { formatNumber } from '@/lib/format'
import { asha, playProfile } from '@/test/profile'
import { renderApp } from '@/test/render-app'
import { api, problem, server } from '@/test/server'

const health: Health = {
  score: 62.1,
  grade: 'C',
  breakdown: {
    'Contact & Links': {
      score: 12,
      max: 15,
      findings: ['LinkedIn missing -- ATS & recruiters <b>expect</b> it.'],
      how: 'Name, email, phone …',
    },
    Skills: { score: 7.4, max: 20, findings: [], how: 'Up to 12 pts for breadth …' },
  },
  domains: ['AI / ML', 'Data Science'],
}
const gap = (changes: Partial<SkillGap> = {}): SkillGap => ({
  skill: 'Kubernetes',
  demand_pct: 24.3,
  role_demand_pct: 41.2,
  jobs_mentioning: 2162,
  role_jobs: 1203,
  role_weighted: true,
  priority: 'High',
  total_jobs: 9007,
  ...changes,
})
const suggestion: Suggestion = {
  title: 'Quantify 4 bullet(s) that have no metrics',
  detail: 'E.g. in "Clinic notes": "Question answering..."',
  severity: 'high',
  category: 'Impact',
}
const career: CareerFit = {
  role: 'Backend Engineer',
  fit_pct: 37,
  evidence: ['fastapi', 'sql'],
  missing: ['kafka'],
}

interface Answers {
  health?: () => Response
  gaps?: SkillGap[]
  suggestions?: Suggestion[]
  careers?: CareerFit[]
}

function play(answers: Answers = {}) {
  const asked: string[] = []
  const get = (part: string, answer: () => Response) =>
    http.get(api(`/v1/profile/${part}`), () => {
      asked.push(part)
      return answer()
    })
  server.use(
    get('health', answers.health ?? (() => HttpResponse.json(health))),
    get('gaps', () => HttpResponse.json(answers.gaps ?? [gap()])),
    get('suggestions', () => HttpResponse.json(answers.suggestions ?? [suggestion])),
    get('careers', () => HttpResponse.json(answers.careers ?? [career])),
  )
  return asked
}
const section = (name: string) => screen.findByRole('region', { name })
const shown = async (name: string, text: string) => {
  const found = await section(name)
  await waitFor(() => {
    expect(found).toHaveTextContent(text)
  })
  return found
}

describe('how you compare', () => {
  test('shows the check, with bars as wide as their most', async () => {
    playProfile()
    play()
    renderApp('/profile/compare')
    const check = await section('Resume check: 62 of 100, grade C')
    expect(check).toHaveTextContent('Contact & Links')
    // The server's words, as text.
    expect(check).toHaveTextContent('LinkedIn missing -- ATS & recruiters <b>expect</b> it.')
    expect(check).toHaveTextContent('12.0 of 15')
    expect([...check.querySelectorAll('rect')].map((it) => it.getAttribute('width'))).toEqual([
      '75.00%',
      '60.00%',
      '100.00%',
      '37.00%',
    ])
    expect(document.title).toBe('How you compare · Job Agent')
    expect(
      await screen.findByText(
        `How your resume reads next to the ${formatNumber(9007)} jobs the agent knows.`,
      ),
    ).toBeVisible()
  })

  test('says how each part is scored when asked', async () => {
    playProfile()
    play()
    renderApp('/profile/compare')
    const button = await screen.findByRole('button', { name: 'Show how each part is scored' })
    expect(screen.queryByText(/Up to 12 pts/)).not.toBeInTheDocument()
    await userEvent.click(button)
    expect(screen.getByText('Scored by: Up to 12 pts for breadth …')).toBeVisible()
    expect(button).toHaveAttribute('aria-expanded', 'true')
  })

  test('shows what helps, what jobs ask for, the roles and the skills', async () => {
    playProfile(
      asha({
        skills: [
          { skill: 'SQL', category: 'Databases', domain: 'General' },
          { skill: 'Python', category: 'Languages', domain: 'General' },
          { skill: 'FAISS', category: 'Databases', domain: 'General' },
        ],
      }),
    )
    play({
      gaps: [gap(), gap({ skill: 'Spark', role_weighted: false, jobs_mentioning: 1, demand_pct: 0.4, priority: 'Low' })],
    })
    renderApp('/profile/compare')
    await shown('What would help most', 'Quantify 4 bullet(s) that have no metrics')
    await shown('What would help most', 'Impact, high priority')
    const skills = await shown('Skills jobs ask for', 'Add one only if you have really used it.')
    expect(skills).toHaveTextContent(
      `Kubernetes${formatNumber(2162)} jobs, 24%High priority, 41% of the ${formatNumber(1203)} jobs in roles that fit`,
    )
    expect(skills).toHaveTextContent(/Spark1 job, 0%Low priority$/)
    // On purpose: the checker trusts the profile.
    expect(within(skills).queryByRole('button')).not.toBeInTheDocument()
    await shown('Roles that fit', 'Backend Engineer37%You have: fastapi, sqlWould add to it: kafka')
    const kinds = await shown('Your skills by kind', 'DatabasesFAISS, SQLLanguagesPython')
    expect(kinds).toHaveTextContent('Fields it sees in your profile: AI / ML, Data Science.')
  })

  test('with nothing to say, says why', async () => {
    playProfile(asha({ skills: [] }))
    play({
      gaps: [],
      suggestions: [],
      careers: [],
      health: () => HttpResponse.json({ ...health, domains: [] }),
    })
    renderApp('/profile/compare')
    const skills = await shown('Skills jobs ask for', 'either there are no jobs yet')
    expect(within(skills).getByRole('link')).toHaveAttribute('href', '/agent')
    await shown('What would help most', 'No major issues found.')
    await shown('Roles that fit', 'does not say enough yet')
    await shown('Your skills by kind', 'There are no skills in your profile.')
    expect(screen.getByText('How your resume reads next to the jobs the agent knows.')).toBeVisible()
  })

  test('without a profile leads to the upload', async () => {
    server.use(http.get(api('/v1/profile'), () => problem(404, 'No profile found.')))
    play({ health: () => problem(404, 'No profile found.') })
    renderApp('/profile/compare')
    expect(await screen.findByRole('link', { name: 'Upload a resume' })).toHaveAttribute('href', '/profile')
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  test('one part that fails leaves the others', async () => {
    playProfile()
    play({ health: () => problem(422, 'No.') })
    renderApp('/profile/compare')
    const check = await section('Resume check')
    expect(await within(check).findByRole('alert')).toHaveTextContent('No.')
    await shown('Roles that fit', 'Backend Engineer')
    play()
    await userEvent.click(within(check).getByRole('button', { name: 'Try again' }))
    expect(await section('Resume check: 62 of 100, grade C')).toBeVisible()
  })
})

test('changes under "Details" survive a look at the other tab, and are not lost by leaving', async () => {
  playProfile()
  const asked = play()
  const app = renderApp('/profile')
  const name = await screen.findByLabelText('Name')
  await userEvent.type(name, ' K')
  await userEvent.click(screen.getByRole('link', { name: 'How you compare' }))
  expect(await screen.findByText('You have changes that are not saved.')).toBeVisible()
  await userEvent.click(screen.getByRole('link', { name: 'Jobs' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Stay here' }))
  expect(app.location()).toBe('/profile/compare')
  await userEvent.click(screen.getByRole('link', { name: 'Details' }))
  expect(await screen.findByLabelText('Name')).toHaveValue(`${asha().name} K`)
  // Once saved, the comparison is asked for again.
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await screen.findByText('Saved.')
  asked.length = 0
  await userEvent.click(screen.getByRole('link', { name: 'How you compare' }))
  await section('Resume check: 62 of 100, grade C')
  expect(screen.queryByText('You have changes that are not saved.')).not.toBeInTheDocument()
  expect(asked).toContain('health')
})
