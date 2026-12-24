/** Requests exactly as written: no tidied path, no waiting for the end. */
import type { IncomingHttpHeaders } from 'node:http'
import { request, type RequestOptions } from 'node:https'

const options = (url: URL): RequestOptions => ({
  host: url.hostname,
  port: url.port || 443,
  servername: url.hostname,
  rejectUnauthorized: false, // Caddy's own certificate authority
  agent: false,
})

export function rawGet(origin: URL, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    request({ ...options(origin), path }, (response) => {
      let body = ''
      response.on('data', (chunk: Buffer) => {
        body += chunk.toString()
      })
      response.on('end', () => {
        resolve({ status: response.statusCode ?? 0, body })
      })
    })
      .on('error', reject)
      .end()
  })
}

interface OpenStream {
  headers: IncomingHttpHeaders
  received: () => string
  ended: () => boolean
}

export function openStream(url: URL, cookie: string): Promise<OpenStream> {
  return new Promise((resolve, reject) => {
    const headers = { Cookie: cookie, 'Accept-Encoding': 'gzip, zstd' }
    request({ ...options(url), path: url.pathname, headers }, (response) => {
      let text = ''
      let ended = false
      response.on('data', (chunk: Buffer) => {
        text += chunk.toString()
      })
      response.on('close', () => {
        ended = true
      })
      resolve({ headers: response.headers, received: () => text, ended: () => ended })
    })
      .on('error', reject)
      .end()
  })
}
