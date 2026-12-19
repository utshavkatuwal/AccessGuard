// src/services/authService.ts — Authentication boundary for the FastAPI backend.
//
// The HttpOnly session cookie is the only session truth: nothing is stored in
// sessionStorage. No credentials are ever checked in the browser.

import { apiFetch, BACKEND_NOT_CONNECTED, isBackendConfigured } from '@/config/api'
import type { User } from '@/types'

export interface LoginCredentials {
  username: string
  password: string
}

export interface RegisterInput {
  username: string
  email: string
  password: string
}

/** Thrown when authentication is attempted while no backend is configured. */
export class BackendNotConnectedError extends Error {
  constructor() {
    super(BACKEND_NOT_CONNECTED)
    this.name = 'BackendNotConnectedError'
  }
}

const requireBackend = () => {
  if (!isBackendConfigured()) throw new BackendNotConnectedError()
}

/** Exchanges credentials for a server session (sets HttpOnly cookies). */
export async function login(credentials: LoginCredentials): Promise<User> {
  requireBackend()
  const session = await apiFetch<{ user: User }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  })
  return session.user
}

/** Creates an account on the backend. Signing in happens afterwards at /login. */
export async function register(input: RegisterInput): Promise<User> {
  requireBackend()
  const result = await apiFetch<{ user: User }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return result.user
}

/**
 * Restores the session from the HttpOnly cookie on app boot.
 * Returns the current user, or null when there is no live session.
 */
export async function me(): Promise<User | null> {
  if (!isBackendConfigured()) return null
  try {
    const result = await apiFetch<{ user: User }>('/auth/me')
    return result.user
  } catch (error) {
    // 401 = no/expired session (normal signed-out state); network errors
    // surface as signed-out too — the login page shows the connection state.
    if (error instanceof Error && 'status' in error && (error as { status: number }).status === 401) {
      return null
    }
    throw error
  }
}

/** Revokes the session server-side and clears cookies. */
export async function logout(): Promise<void> {
  if (!isBackendConfigured()) return
  await apiFetch<void>('/auth/logout', { method: 'POST' })
}
