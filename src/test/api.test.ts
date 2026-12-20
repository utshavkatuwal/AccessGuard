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
