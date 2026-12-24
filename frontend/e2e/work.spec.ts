/** The whole way of an application, with a worker and a fake language model. */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, logIn, markDocument, test } from './support'

// Wider than the desk: the list and the sheet are side by side.
test.use({ viewport: { width: 1360, height: 900 } })

const waitingIn = (page: Page) => page.getByRole('region', { name: 'Waiting for you' })
const inboxLink = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Inbox/ })

/** What the link's address gives, by a click where the test browser can do that:
 * Playwright's WebKit downloads nothing from a self-signed address. */
async function download(page: Page, name: string, byClick: boolean): Promise<void> {
  const link = page.getByRole('link', { name })
  await expect(link).toHaveAttribute('download')
  let content: Buffer
  if (byClick) {
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()])
    expect(file.suggestedFilename()).toMatch(/\.docx$/)
    content = await readFile(await file.path())
  } else {
    const response = await page.request.get((await link.getAttribute('href')) ?? '')
    expect(response.ok()).toBe(true)
    expect(response.headers()['content-disposition']).toMatch(/^attachment; .*\.docx/)
    content = await response.body()
  }
  // A .docx is a zip file.
  expect(content.subarray(0, 2).toString()).toBe('PK')
  expect(content.length).toBeGreaterThan(5000)
}

test('draft a job, see it arrive, edit it, approve it, download both files', async ({
  browserName,
  context,
  page: jobs,
  refusals,
}) => {
  test.slow() // four tasks of the worker, one after another
  await jobs.goto('/jobs?q=genai')
  await logIn(jobs)
  await jobs.getByRole('link', { name: /^GenAI Developer/ }).click()

  // The inbox is open in another tab, and nobody touches it.
  const inbox = await context.newPage()
  await inbox.goto('/inbox')
  await expect(inboxLink(inbox)).toHaveAccessibleName('Inbox 4 waiting for you')
  await expect(inbox.getByText('Live', { exact: true })).toBeVisible()
  const sameDocument = await markDocument(inbox)

  await jobs.getByRole('button', { name: 'Draft an application' }).click()
  await expect(jobs.getByRole('link', { name: 'Open the application' })).toBeVisible()

  const row = waitingIn(inbox).getByRole('link', { name: /^GenAI Developer/ })
  await expect(row).toBeVisible({ timeout: 30_000 })
  await expect(inboxLink(inbox)).toHaveAccessibleName('Inbox 5 waiting for you')
  await row.click()
  await expect(inbox.getByRole('heading', { name: 'GenAI Developer' })).toBeVisible()

  // Something that the profile doesn't have is only kept if one says so.
  await inbox.getByRole('button', { name: 'Edit' }).click()
  const text = 'I would like to work on study tools at Lantern Learning, and I know Kubernetes.'
  await inbox.getByLabel('Paragraph 1').fill(text)
  refusals.push({ status: 422, path: /\/decision$/ })
  await inbox.getByRole('button', { name: 'Save changes' }).click()
  await expect(inbox.getByRole('alert')).toContainText('Not saved yet.')
  await expect(inbox.getByText('Kubernetes is not in your profile')).toBeVisible()
  await expect(inbox.getByLabel('Paragraph 1')).toHaveValue(text)
  await inbox.getByRole('checkbox', { name: 'Keep it anyway. It is true.' }).check()
  await inbox.getByRole('button', { name: 'Save changes' }).click()

  const approve = inbox.getByRole('button', { name: /^Approve/ })
  await expect(approve).toBeVisible({ timeout: 30_000 })
  await expect(inbox.getByRole('article')).toContainText(text)
  await approve.click()
  await expect(inbox.getByRole('heading', { name: 'Ready to apply', level: 3 })).toBeVisible({
    timeout: 30_000,
  })
  await download(inbox, 'Resume, .docx', browserName !== 'webkit')
  await download(inbox, 'Cover letter, .docx', browserName !== 'webkit')

  await inbox.getByRole('button', { name: 'I have applied' }).click()
  await expect(inbox.getByRole('heading', { name: 'You applied today' })).toBeVisible()
  await sameDocument()
  // The first tab followed all of it.
  await expect(jobs.getByRole('article')).toContainText('Ready to apply')
})

test('decline another one', async ({ page }) => {
  await page.goto('/inbox')
  await logIn(page)
  const row = waitingIn(page).getByRole('link', { name: /^Backend Engineer, ML Platform/ })
  await row.click()
  await expect(page.getByRole('heading', { name: 'Backend Engineer, ML Platform' })).toBeVisible()
  await page.getByRole('button', { name: 'Decline' }).click()
  await expect(page.getByLabel('Why not this one?')).toBeFocused()
  await page.keyboard.type('Too much infrastructure')
  await page.keyboard.press('Enter')
  await expect(row).toBeHidden({ timeout: 30_000 })
  await expect(inboxLink(page)).toHaveAccessibleName('Inbox 3 waiting for you')

  // It is not gone: the job leads to it, and it says why.
  await page.goto('/jobs?q=platform')
  await page.getByRole('link', { name: /^Backend Engineer, ML Platform/ }).click()
  await page.getByRole('link', { name: 'Open the application' }).click()
  await expect(page.getByText('Your reason: Too much infrastructure')).toBeVisible()
})

const trackerIn = (page: Page, group: string) => page.getByRole('region', { name: group })
const situation = (page: Page) => page.getByRole('article').getByRole('status')

test('apply, get a reminder, follow up', async ({ context, page }) => {
  await page.goto('/tracker')
  await logIn(page)
  const inbox = await context.newPage()
  await inbox.goto('/inbox')

  // Approved and built: it was applied for just now.
  await trackerIn(page, 'Ready to apply').getByRole('link', { name: /^Search Engineer/ }).click()
  await expect(page.getByRole('heading', { name: 'Search Engineer' })).toBeVisible()
  await expect(situation(page)).toContainText('Your files are ready.')
  await page.getByLabel('What happened?').fill('Their form asked for a portfolio.')
  await page.getByRole('button', { name: 'I applied' }).click()
  await expect(situation(page)).toContainText('You applied today.')
  await expect(situation(page)).toContainText('You get a reminder')
  const newest = page.getByRole('list', { name: /^What happened/ }).getByRole('listitem').first()
  await expect(newest).toContainText('With version 1 of the resume and letter.')
  await expect(newest).toContainText('Their form asked for a portfolio.')
  await expect(trackerIn(page, 'No reply yet').getByRole('link', { name: /^Search Engineer/ })).toBeVisible()
  await expect(trackerIn(inbox, 'Ready to apply').getByRole('link', { name: /Rivulet/ })).toBeHidden()

  // A week after another one, the worker has made a reminder of it.
  const reminder = trackerIn(inbox, 'Time to follow up').getByRole('link', { name: /Quillon Retail/ })
  await expect(reminder).toBeVisible({ timeout: 30_000 })
  await trackerIn(page, 'Time to follow up').getByRole('link', { name: /^Data Analyst/ }).click()
  await expect(situation(page)).toContainText('have not logged a reply')
  await page.getByRole('button', { name: 'I followed up' }).click()
  await expect(situation(page)).toContainText('followed up today')
  await expect(newest).toContainText('You followed up')
  await expect(trackerIn(page, 'No reply yet').getByRole('link', { name: /^Data Analyst/ })).toBeVisible()
  await expect(trackerIn(page, 'Time to follow up')).toBeHidden()
  await expect(reminder).toBeHidden()

  // What was sent is one step away.
  await page.getByRole('link', { name: 'What you sent' }).click()
  await expect(page.getByRole('article')).toContainText('role at Quillon Retail')
})

test('what you tell the agent counts in its next run', async ({ page }) => {
  await page.goto('/agent/memory')
  await logIn(page)
  const said = page.getByRole('status').filter({ hasText: /^(Added|Switched off|In use again|Deleted): / })

  // With the keyboard.
  await page.getByLabel('Company', { exact: true }).focus()
  await page.keyboard.type('civic grid')
  await page.keyboard.press('Enter')
  await expect(said).toHaveText(/^Added: Avoid civic grid\.$/i)
  const told = page.getByRole('region', { name: 'You told it' })
  await expect(told.getByRole('listitem').filter({ hasText: /Avoid Civic Grid/ })).toBeVisible()

  // Another one: off, and still off after a reload; then gone.
  await page.getByLabel('Tell it something').selectOption({ label: 'Prefer a place' })
  await page.getByLabel('Place').fill('Pune')
  await page.getByLabel('Place').press('Enter')
  await expect(said).toHaveText('Added: Prefer jobs in Pune.')
  const inUse = page.getByRole('checkbox', { name: /Prefer jobs in Pune$/ })
  await inUse.focus()
  await page.keyboard.press('Space')
  await expect(said).toHaveText('Switched off: Prefer jobs in Pune.')
  await page.reload()
  await expect(inUse).not.toBeChecked()
  await page.getByRole('button', { name: /^Delete.*Prefer jobs in Pune$/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(said).toHaveText('Deleted: Prefer jobs in Pune.')
  await expect(inUse).toBeHidden()

  // What it learned says why.
  const learned = page.getByRole('region', { name: 'It learned from your decisions' })
  const marram = learned.getByRole('listitem').filter({ hasText: 'Avoid Marram Foods' }).first()
  await marram.getByRole('button', { name: 'You declined 2 of its drafts and approved none' }).click()
  await expect(marram).toContainText('Your reason: Mostly dashboards')

  // A run over the few jobs that are left: Civic Grid's is out.
  await page.getByRole('link', { name: 'Activity' }).click()
  await page.getByRole('button', { name: 'Draft now' }).click()
  await page.getByRole('button', { name: 'Start drafting' }).click()
  const sum = page.getByRole('table', { name: 'How the run got to its drafts' })
  await expect(sum.getByRole('row', { name: /1 is one to avoid/ })).toBeVisible({ timeout: 40_000 })
  await expect(sum.getByRole('row', { name: /drafts? (was|were) started/ })).toBeVisible()
  await page.getByRole('link', { name: 'Open the inbox' }).first().click()
  await expect(waitingIn(page).getByRole('link', { name: /^Research Engineer/ })).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByText('Civic Grid')).toBeHidden()
})

test('add a job that the agent never saw', async ({ page }) => {
  await page.goto('/tracker')
  await logIn(page)
  await page.getByRole('link', { name: 'Add a job yourself' }).click()
  await page.getByLabel('Company').fill('Bramble Works')
  await page.getByLabel('Job title').fill('Junior Python Developer')
  await page.getByLabel('Note, if you want one').fill('A friend works there.')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Junior Python Developer' })).toBeVisible()
  await expect(situation(page)).toContainText('You applied today.')
  await expect(page.getByRole('article')).toContainText('A friend works there.')
  await expect(trackerIn(page, 'No reply yet').getByRole('link', { name: /^Junior Python/ })).toBeVisible()
})

test('see how you compare', async ({ page }) => {
  await page.goto('/profile')
  await logIn(page)
  await page.getByRole('link', { name: 'How you compare' }).click()
  await expect(page.getByRole('heading', { name: /^Resume check: \d+ of 100, grade [A-F]/ })).toBeVisible()
  await expect(page.getByText(/LinkedIn/).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Roles that fit' })).toBeVisible()
  await page.getByRole('button', { name: 'Show how each part is scored' }).click()
  await expect(page.getByText(/^Scored by: Name, email, phone/)).toBeVisible()
  await expect(page.getByText(/^Loading/)).toHaveCount(0)
})
