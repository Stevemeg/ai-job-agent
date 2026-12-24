import { expect, logIn, markDocument, requestScan, test } from './support'

test('log in, watch the agent, log out everywhere', async ({ context, page }) => {
  // Asked for a page, sent to the login, and back.
  await page.goto('/agent?from=test')
  await expect(page).toHaveURL('/login?next=%2Fagent%3Ffrom%3Dtest')
  await logIn(page)
  await expect(page).toHaveURL('/agent?from=test')

  // The cookie is out of reach of scripts, and nothing else is stored.
  const [cookie, ...others] = await context.cookies()
  expect(others).toEqual([])
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' })
  expect(
    await page.evaluate(() => [document.cookie, localStorage.length, sessionStorage.length]),
  ).toEqual(['', 0, 0])

  // From Postgres to the page.
  await expect(page.getByRole('main').getByText('4 waiting for you')).toBeVisible()
  await expect(page.getByText('Live', { exact: true })).toBeVisible()

  // A change arrives without a reload.
  const sameDocument = await markDocument(page)
  await expect(page.getByRole('heading', { name: '31 of 32 job boards answered' })).toBeVisible()
  await requestScan(context.request)
  await expect(page.getByRole('button', { name: 'Reading job boards…' })).toBeDisabled()
  await sameDocument()

  // A reload keeps the login: the CSRF token comes from the session again.
  await page.reload()
  await expect(page.getByText('Live', { exact: true })).toBeVisible()

  // A second tab is logged out with the first, by itself.
  const second = await context.newPage()
  // The old address still works.
  await second.goto('/status')
  await expect(second).toHaveURL('/agent')
  await expect(second.getByText('Live', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL('/login')
  await expect(second).toHaveURL('/login?next=%2Fagent')
  await expect(second.getByText('Your session has ended.')).toBeVisible()

  // And the address is no way in.
  await page.goto('/agent')
  await expect(page.getByLabel('Password')).toBeVisible()
})

test('ask for the job boards and for drafts while no worker runs', async ({ context, page }) => {
  // The scan of the test before is still in the queue.
  await page.goto('/agent')
  await logIn(page)
  await expect(page.getByRole('button', { name: 'Reading job boards…' })).toBeDisabled()
  await expect(page.getByRole('main').getByText('No worker is running.').first()).toBeVisible()
  const other = await context.newPage()
  await other.goto('/agent')

  // It asks first, and one can go back.
  const start = page.getByRole('button', { name: 'Draft now' })
  await start.click()
  const question = page.getByRole('heading', { name: 'Draft for the best matches now?' })
  await expect(question).toBeFocused()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(start).toBeFocused()
  await start.click()
  await page.getByRole('button', { name: 'Start drafting' }).click()
  await expect(page.getByRole('heading', { name: 'Choosing jobs and drafting' })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Drafting…' })).toBeDisabled()
  await expect(other.getByRole('button', { name: 'Drafting…' })).toBeDisabled()
})

test('a page that does not exist', async ({ page }) => {
  await page.goto('/nowhere')
  await logIn(page)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
})

test('with less motion, a new theme is there at once', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/login')
  await expect(page.getByLabel('Password')).toBeVisible()
  const transitions = await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
    return document.getAnimations().length
  })
  expect(transitions).toBe(0)
})
