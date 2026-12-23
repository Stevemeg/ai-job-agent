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
