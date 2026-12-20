// Guards for the root cause of the recurring "Session expired" report.
//
// The bug was a cross-site cookie boundary: the page was served from one
// host while VITE_API_BASE_URL pointed at another, so the browser dropped the
// SameSite=Lax session cookie and every workspace call came back 401. These
// tests pin both halves of the fix — requests must stay same-origin, and only
// a real 401 may ever be classified as an expired session.

import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiFetch } from '@/config/api'

const ok = () => Promise.resolve(new Response('{"user":{}}', { status: 200 }))

describe('request origin', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('issues same-origin requests when the API base is relative', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '/api/v1')
    const fetchMock = vi.fn(ok)
    vi.stubGlobal('fetch', fetchMock)

    await apiFetch('/auth/me')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    // A relative URL means the request goes to the page's own origin, so the
    // SameSite=Lax session cookie is stored and sent no matter which hostname
    // the UI is opened with.
    expect(url).toBe('/api/v1/auth/me')
    expect(url).not.toMatch(/^https?:\/\//)
    expect(init.credentials).toBe('include')
  })

  it('still honours an explicitly configured absolute base', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://127.0.0.1:8000/api/v1')
    const fetchMock = vi.fn(ok)
    vi.stubGlobal('fetch', fetchMock)

    await apiFetch('/auth/me')

    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
      'http://127.0.0.1:8000/api/v1/auth/me'
    )
  })
})

describe('failure classification', () => {
  it('treats only a 401 as an expired session', () => {
    expect(new ApiError(401, 'session_expired', 'x').isSessionExpired).toBe(true)

    const notExpired = [
      new ApiError(0, 'network_error', 'x'),
      new ApiError(400, 'validation_error', 'x'),
      new ApiError(403, 'csrf_failed', 'x'),
      new ApiError(404, 'not_found', 'x'),
      new ApiError(409, 'conflict', 'x'),
      new ApiError(422, 'validation_error', 'x'),
      new ApiError(429, 'rate_limited', 'x'),
      new ApiError(500, 'internal_error', 'x'),
      new ApiError(503, 'unavailable', 'x'),
    ]
    for (const error of notExpired) {
      expect(
        error.isSessionExpired,
        `${error.status} must not read as an expired session`
      ).toBe(false)
    }

    expect(new ApiError(0, 'network_error', 'x').isNetworkError).toBe(true)
    expect(new ApiError(401, 'session_expired', 'x').isNetworkError).toBe(false)
  })
})

describe('shipped configuration', () => {
  it('.env.example keeps the API base relative so cookies stay same-site', () => {
    const example = fs.readFileSync(
      path.resolve(process.cwd(), '.env.example'),
      'utf8'
    )
    const line = example
      .split('\n')
      .find((entry) => entry.startsWith('VITE_API_BASE_URL='))
    expect(line, 'VITE_API_BASE_URL must be declared').toBeDefined()

    const value = line!.slice('VITE_API_BASE_URL='.length).trim()
    expect(value, 'an absolute URL re-creates the cross-site cookie bug').toBe(
      '/api/v1'
    )
    expect(value).not.toMatch(/^https?:\/\//)
  })

  it('vite.config.ts proxies /api so the browser never leaves its origin', () => {
    const config = fs.readFileSync(
      path.resolve(process.cwd(), 'vite.config.ts'),
      'utf8'
    )
    expect(config).toMatch(/['"]\/api['"]\s*:/)
    expect(config).toMatch(/VITE_PROXY_TARGET/)
  })
})
