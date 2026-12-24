import { request as playwright, type APIResponse } from '@playwright/test'
import { openStream, rawGet } from './raw'
import { expect, PASSWORD, test, type SessionInfo } from './support'

const policy = (response: APIResponse) =>
  new Map(
    (response.headers()['content-security-policy'] ?? '').split(';').map((directive) => {
      const [name = '', ...values] = directive.trim().split(/\s+/)
      return [name, values.join(' ')]
    }),
  )

test.describe('only /api/v1 and /api/healthz reach the API', () => {
  for (const path of [
    '/api',
    '/api/',
    '/api/readyz',
    '/api/metrics',
    '/api/docs',
    '/api/docs/oauth2-redirect',
    '/api/redoc',
    '/api/openapi.json',
    '/api/v1',
    '/api/healthz/x',
    '/API/metrics',
    '/api//metrics',
    '//api/metrics',
    '/api/v1/../metrics',
    '/api/v1/%2e%2e/metrics',
    '/api/v1/..%2fmetrics',
    '/api/v1/%252e%252e/metrics',
    '/api/v1//../metrics',
    '/api/v1/..;/metrics',
    '/api/v1/..\\metrics',
  ]) {
    test(`${path} is a 404`, async ({ baseURL }) => {
      // Not page.request: that would tidy up the path first.
      const { status, body } = await rawGet(new URL(baseURL ?? ''), path)
      expect(body).not.toMatch(/openapi|swagger|process_|# HELP|"checks"/i)
      expect(status).toBe(404)
    })
  }

  test('healthz answers', async ({ request }) => {
    const response = await request.get('/api/healthz')
    expect(response.status()).toBe(200)
  })

  test('the API asks for a login', async ({ request }) => {
    const response = await request.get('/api/v1/overview')
    expect(response.status()).toBe(401)
    expect(response.headers()['content-type']).toContain('application/problem+json')
    expect(response.headers()['cache-control']).toContain('no-store')
  })
})

test('security headers on everything', async ({ request }) => {
  for (const path of ['/', '/login', '/theme.js', '/api/healthz', '/api/v1/overview', '/api/docs']) {
    const response = await request.get(path)
    const headers = response.headers()
    expect(headers['x-content-type-options'], path).toBe('nosniff')
    expect(headers['referrer-policy'], path).toBe('same-origin')
    expect(headers, path).not.toHaveProperty('strict-transport-security')
    const csp = policy(response)
    expect(csp.get('default-src'), path).toBe("'none'")
    expect(csp.get('script-src'), path).toBe("'self'")
    expect(csp.get('style-src'), path).toBe("'self'")
    expect(csp.get('frame-ancestors'), path).toBe("'none'")
    expect(headers['content-security-policy'], path).not.toMatch(/unsafe|\*|data:|https?:/)
  }
})

test('index.html is never cached, hashed assets for a year', async ({ request }) => {
  const index = await request.get('/')
  expect(index.headers()['cache-control']).toBe('no-store')
  const assets = [...(await index.text()).matchAll(/"(\/assets\/[^"]+)"/g)].map((match) => match[1])
  expect(assets.length).toBeGreaterThanOrEqual(2)
  for (const asset of assets) {
    const response = await request.get(asset ?? '')
    expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
    const encoding = response.headers()['content-encoding']
    // A font is compressed as it is; doing it twice only costs time.
    if (asset?.endsWith('.woff2')) expect(encoding, asset).toBeUndefined()
    else expect(encoding, asset).toMatch(/gzip|zstd/)
  }
  const missing = await request.get('/assets/index-00000000.js')
  expect(missing.status()).toBe(404)
  expect(missing.headers()['cache-control'] ?? '').not.toContain('immutable')

  // A page of the app, whatever its address.
  const page = await request.get('/some/page')
  expect(page.status()).toBe(200)
  expect(page.headers()['content-type']).toContain('text/html')
  expect(page.headers()['cache-control']).toBe('no-store')
})

test('the event stream is neither buffered nor compressed', async ({ baseURL }) => {
  const api = await playwright.newContext({ baseURL, ignoreHTTPSErrors: true })
  const login = await api.post('/api/v1/auth/login', {
    data: { password: PASSWORD },
    headers: { Origin: new URL(baseURL ?? '').origin },
  })
  expect(login.ok(), await login.text()).toBe(true)
  const { csrf_token } = (await login.json()) as SessionInfo
  const cookies = (await api.storageState()).cookies.map(({ name, value }) => `${name}=${value}`)
  const stream = await openStream(new URL('/api/v1/events', baseURL), cookies.join('; '))
  expect(stream.headers['content-type']).toContain('text/event-stream')
  expect(stream.headers['content-encoding']).toBeUndefined()
  // Something arrives while the stream stays open: nobody holds it back.
  await expect.poll(() => stream.received(), { timeout: 20_000 }).not.toBe('')
  expect(stream.ended()).toBe(false)
  // Logging out ends it.
  await api.post('/api/v1/auth/logout', { headers: { 'X-CSRF-Token': csrf_token } })
  await expect.poll(() => stream.ended()).toBe(true)
  await api.dispose()
})

test('a made-up X-Forwarded-For is no way around the login throttle', async ({ baseURL }) => {
  const statuses: number[] = []
  for (let i = 1; i <= 8; i++) {
    const client = await playwright.newContext({ baseURL, ignoreHTTPSErrors: true })
    const response = await client.post('/api/v1/auth/login', {
      data: { password: 'not the password' },
      headers: {
        Origin: new URL(baseURL ?? '').origin,
        'X-Forwarded-For': `203.0.113.${i}`,
        Forwarded: `for=203.0.113.${i}`,
        'X-Real-IP': `203.0.113.${i}`,
      },
    })
    statuses.push(response.status())
    await client.dispose()
  }
  // One address has 5 attempts without a pause; 8 addresses would have 40.
  expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401])
  expect(statuses).toContain(429)
})
