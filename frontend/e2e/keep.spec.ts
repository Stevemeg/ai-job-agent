/** Nothing that a person wrote or did gets lost: not with another email, and
 * not when the same thing is changed in two tabs. */
import type { APIRequestContext, Page } from '@playwright/test'
import type { components } from '../src/api/schema'
import { look, SIZES } from './look'
import { expect, historyOf, logIn, test, type SessionInfo } from './support'

type Schemas = components['schemas']

const profileOf = async (request: APIRequestContext) =>
  (await (await request.get('/api/v1/profile')).json()) as Schemas['Profile']

/** The profile is one file: what a test does to it is undone. */
async function putBack(request: APIRequestContext, profile: Schemas['Profile']): Promise<void> {
  const session = (await (await request.get('/api/v1/auth/session')).json()) as SessionInfo
  await request.put('/api/v1/profile', {
    headers: { 'X-CSRF-Token': session.csrf_token },
    data: profile,
  })
}

const saved = (page: Page) => page.getByText('Saved.', { exact: true })

test('another email: the same tracker, memories and applications', async ({ page }) => {
  await page.goto('/profile')
  await logIn(page)
  await expect(page.getByLabel('Email')).toHaveValue('asha@example.com')
  const before = await profileOf(page.request)
  const history = await historyOf(page.request)
  try {
    await page.getByLabel('Email').fill('asha.example@mail.example')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(saved(page)).toBeVisible()
    expect((await profileOf(page.request)).email).toBe('asha.example@mail.example')
    expect(await historyOf(page.request)).toEqual(history)
    await page.goto('/tracker')
    await expect(page.getByText('You applied for 5 jobs. One led to an interview.')).toBeVisible()
    await page.goto('/agent/memory')
    await expect(page.getByText('Avoid Marram Foods').first()).toBeVisible()
    await page.goto('/inbox')
    await expect(page.getByRole('link', { name: 'Inbox 4 waiting for you' })).toBeVisible()
  } finally {
    await putBack(page.request, before)
  }
})

test('a letter edited in two tabs', async ({ context, page: mine }) => {
  test.slow() // two tasks of the worker
  await mine.setViewportSize(SIZES[0])
  await mine.goto('/inbox')
  await logIn(mine)
  await mine.getByRole('link', { name: /^AI Engineer.*Kaveri Health/ }).click()
  await mine.getByRole('button', { name: 'Edit' }).click()
  const other = await context.newPage()
  await other.goto(mine.url())
  await other.getByRole('button', { name: 'Edit' }).click()

  // Here the opening and the second paragraph are written anew.
  const opening = 'I am applying for the AI Engineer role at Kaveri Health. I like small teams.'
  const second = 'In Clinic Notes Assistant I built question answering over clinic notes.'
  await mine.getByLabel('Paragraph 1').fill(opening)
  await mine.getByLabel('Paragraph 2').fill(second)
  // There the claim that nothing supports goes out, and the second one changes too.
  const honest = 'I have also built a planner that routes work between five agents.'
  await other.getByLabel('Paragraph 2').fill('I built Clinic Notes Assistant with FastAPI and Docker.')
  await other.getByLabel('Paragraph 3').fill(honest)
  await other.getByRole('button', { name: 'Save changes' }).click()
  await expect(other.getByRole('article')).toContainText(honest, { timeout: 30_000 })
  await expect(other.getByRole('button', { name: 'Edit' })).toBeVisible({ timeout: 30_000 })

  await expect(mine.getByRole('heading', { name: 'This draft has changed' })).toBeVisible()
  await expect(mine.getByLabel('Paragraph 1')).toHaveValue(opening)
  await mine.getByRole('button', { name: 'Go on with my text' }).click()
  await expect(mine.getByText('Your text and version 2 are together now.')).toBeVisible()
  await expect(mine.getByLabel('Paragraph 1')).toHaveValue(opening)
  await expect(mine.getByLabel('Paragraph 3')).toHaveValue(honest)
  const both = mine.getByRole('group', { name: 'Paragraph 2' })
  await expect(both).toContainText(second)
  await expect(both).toContainText('I built Clinic Notes Assistant with FastAPI and Docker.')
  for (const size of SIZES) {
    await mine.setViewportSize(size)
    await look(mine, 'merge')
  }
  await mine.setViewportSize(SIZES[0])
  await mine.getByRole('button', { name: 'Keep my text for Paragraph 2' }).click()
  await expect(mine.getByLabel('Paragraph 2')).toHaveValue(second)
  await mine.getByRole('button', { name: 'Save changes' }).click()

  const letter = mine.getByRole('article')
  await expect(mine.getByRole('button', { name: 'Edit' })).toBeVisible({ timeout: 30_000 })
  for (const text of [opening, second, honest]) await expect(letter).toContainText(text)
  await expect(letter).not.toContainText('large-scale agent systems in production')
})

test('a profile edited in two tabs', async ({ context, page: mine, refusals }) => {
  await mine.setViewportSize(SIZES[0])
  await mine.goto('/profile')
  await logIn(mine)
  await expect(mine.getByLabel('Grade')).toHaveValue('8.1')
  const before = await profileOf(mine.request)
  const other = await context.newPage()
  await other.goto('/profile')
  try {
    await mine.getByLabel('LinkedIn').fill('https://linkedin.com/in/asha-example')
    await mine.getByLabel('Grade').fill('8.2')

    await other.getByLabel('Phone').fill('+91 98888 88888')
    await other.getByLabel('Grade').fill('8.4')
    await other.getByRole('button', { name: 'Save changes' }).click()
    await expect(saved(other)).toBeVisible()

    refusals.push({ status: 412, path: /\/profile$/ })
    await mine.getByRole('button', { name: 'Save changes' }).click()
    await expect(mine.getByRole('heading', { name: 'Your profile has changed' })).toBeVisible()
    await mine.getByRole('button', { name: 'Go on with my changes' }).click()
    await expect(mine.getByText('Your changes and the newer profile are together now.')).toBeVisible()
    await expect(mine.getByLabel('Phone')).toHaveValue('+91 98888 88888')
    await expect(mine.getByLabel('LinkedIn')).toHaveValue('https://linkedin.com/in/asha-example')
    for (const size of SIZES) {
      await mine.setViewportSize(size)
      await look(mine, 'profile-merge')
    }
    await mine.setViewportSize(SIZES[0])
    await mine.getByRole('button', { name: /^Take this one for/ }).click()
    await mine.getByRole('button', { name: 'Save changes' }).click()
    await expect(saved(mine)).toBeVisible()
    const after = await profileOf(mine.request)
    expect(after).toMatchObject({
      phone: '+91 98888 88888',
      linkedin: 'https://linkedin.com/in/asha-example',
      education: [{ cgpa: '8.4' }],
    })
  } finally {
    await putBack(mine.request, before)
  }
})
