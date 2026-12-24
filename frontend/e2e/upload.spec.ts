/** A new resume replaces the profile, and the scores are for the old one. */
import type { components } from '../src/api/schema'
import { look, SIZES } from './look'
import { NEW_RESUME } from './resume-pdf'
import { expect, historyOf, logIn, test, type SessionInfo } from './support'

type Schemas = components['schemas']

test('a new resume, and an outdated ranking', async ({ page }) => {
  test.slow()
  await page.goto('/profile')
  await logIn(page)
  await expect(page.getByLabel('Grade')).toHaveValue('8.1')
  const before = (await (await page.request.get('/api/v1/profile')).json()) as Schemas['Profile']
  const history = await historyOf(page.request)
  try {
    await page.getByLabel('Resume', { exact: true }).setInputFiles({
      name: 'resume.pdf',
      mimeType: 'application/pdf',
      buffer: NEW_RESUME,
    })
    await expect(page.getByRole('heading', { name: 'Worth a second look' })).toBeFocused()
    await expect(page.getByText('Institution missing from education.')).toBeVisible()
    await expect(page.getByLabel('Grade')).toHaveValue('')
    // Another email, the same person.
    await expect(page.getByLabel('Email')).toHaveValue('asha.new@example.com')
    expect(await historyOf(page.request)).toEqual(history)
    const bar = page.getByText('Your ranking is from before your last change.')
    for (const size of SIZES) {
      await page.setViewportSize(size)
      await expect(bar).toBeVisible()
      await look(page, 'profile-uploaded')
    }
    // Only a click ranks again, and nobody clicked.
    const answer = await page.request.get('/api/v1/rankings/status')
    expect(((await answer.json()) as Schemas['RankingStatus']).state).not.toBe('running')
    await page.goto('/jobs')
    for (const size of SIZES) {
      await page.setViewportSize(size)
      await expect(bar).toBeVisible()
      await expect(page.getByRole('link', { name: /^AI Engineer.*Kaveri Health/ })).toBeVisible()
      await look(page, 'jobs-outdated')
    }
  } finally {
    const session = (await (await page.request.get('/api/v1/auth/session')).json()) as SessionInfo
    await page.request.put('/api/v1/profile', {
      headers: { 'X-CSRF-Token': session.csrf_token },
      data: before,
    })
  }
})
