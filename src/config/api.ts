// src/config/api.ts — Centralized API configuration for the AccessGuard frontend.
//
// Every backend request goes through apiFetch: it knows the base URL, attaches
// the session cookie (credentials: 'include'), echoes the readable CSRF cookie
// in the X-CSRF-Token header for state-changing requests, and normalizes
// failures into ApiError so pages can distinguish validation, session, and
// connectivity problems. Presentation code never builds URLs itself.

// Read lazily so tests (and builds) can vary the configured origin at runtime.
const baseUrl = (): string => import.meta.env.VITE_API_BASE_URL ?? ''

/** The configured backend base URL, or '' when no backend is configured. */
export const API_BASE_URL = baseUrl()

/** True once a backend origin has been configured for this build. */
export const isBackendConfigured = (): boolean => baseUrl().length > 0

/** Honest, user-facing message used when no backend origin is configured. */
export const BACKEND_NOT_CONNECTED =
  'The AccessGuard backend is not connected to this build, so sign-in is disabled. No demo credentials exist. Authentication is enabled automatically once the FastAPI service is configured through VITE_API_BASE_URL.'

/** Normalized API failure. `status === 0` means the backend was unreachable. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Array<{ field: string; message: string }>

  constructor(
    status: number,
    code: string,
    message: string,
    details: Array<{ field: string; message: string }> = []
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }

  /** True when the failure is "backend unreachable" rather than a rejection. */
  get isNetworkError(): boolean {
    return this.status === 0
  }

  /** True when the session is gone and the user must sign in again. */
  get isSessionExpired(): boolean {
    return this.status === 401
  }
}

/**
 * Backend origin for error copy. A relative base (the normal case: the dev
 * proxy or a same-origin reverse proxy) has no origin of its own — the page's
 * origin is what actually carries the request.
 */
const backendOrigin = (base: string): string => {
  if (/^https?:\/\//i.test(base)) {
    return base.replace(/\/+$/, '').replace(/\/api\/v1$/, '')
  }
  return typeof window === 'undefined' ? base : window.location.origin
}

const readCsrfToken = (): string | null => {
  try {
    const match = document.cookie.match(/(?:^|;\s*)accessguard_csrf=([^;]+)/)
    return match ? decodeURIComponent(match[1]) : null
  } catch {
    return null
  }
}

/**
 * Typed JSON fetch for the FastAPI backend.
 * Throws ApiError for every failure — there is no local data source to fall
 * back to, so a missing backend is always surfaced rather than hidden.
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!isBackendConfigured()) {
    throw new ApiError(0, 'backend_not_connected', BACKEND_NOT_CONNECTED)
  }

  const method = (init?.method ?? 'GET').toUpperCase()
  const headers = new Headers(init?.headers)
  // FormData bodies carry their own multipart boundary — forcing JSON here
  // would corrupt file uploads (specification import).
  if (!(init?.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCsrfToken()
    if (csrf) headers.set('X-CSRF-Token', csrf)
  }

  let response: Response
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      ...init,
      method,
      headers,
      credentials: 'include',
    })
  } catch {
    throw new ApiError(
      0,
      'network_error',
      'Cannot reach the AccessGuard backend at ' +
        `${backendOrigin(baseUrl())}. Make sure it is running and try again.`
    )
  }

  if (response.status === 204) {
    return undefined as T
  }

  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }

  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string; details?: Array<{ field: string; message: string }> } })?.error
    throw new ApiError(
      response.status,
      error?.code ?? 'request_failed',
      error?.message ?? `Request failed (${response.status}).`,
      error?.details ?? []
    )
  }

  return payload as T
}
