import { expect, logIn, markDocument, requestScan, test } from './support'

test('log in, watch the status change, log out everywhere', async ({ context, page }) => {
  // Asked for a page, sent to the login, and back.
  await page.goto('/status?from=test')
  await expect(page).toHaveURL('/login?next=%2Fstatus%3Ffrom%3Dtest')
  await logIn(page)
  await expect(page).toHaveURL('/status?from=test')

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
  const lastScan = page.locator('section', { has: page.getByRole('heading', { name: 'Last scan' }) })
  const sameDocument = await markDocument(page)
  await expect(lastScan.getByText('Done')).toBeVisible()
  await requestScan(context.request)
  await expect(lastScan.getByText(/waiting for a worker/)).toBeVisible()
  await expect(lastScan.getByText('Running')).toBeVisible()
  await sameDocument()

  // A reload keeps the login: the CSRF token comes from the session again.
  await page.reload()
  await expect(page.getByText('Live', { exact: true })).toBeVisible()

  // A second tab is logged out with the first, by itself.
  const second = await context.newPage()
  await second.goto('/status')
  await expect(second.getByText('Live', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL('/login')
  await expect(second).toHaveURL('/login?next=%2Fstatus')
  await expect(second.getByText('Your session has ended.')).toBeVisible()

  // And the address is no way in.
  await page.goto('/status')
  await expect(page.getByLabel('Password')).toBeVisible()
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
