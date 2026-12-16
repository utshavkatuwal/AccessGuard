// src/mock/auth.ts — DEVELOPMENT-ONLY in-memory mock authentication.
// There is no backend, no token, and no real credential verification in Phase 1.

import type { User } from '@/types'
import { createDemoToken, verifyDemoToken } from '@/lib/demoToken'

interface MockAccount {
  user: User
  // null means the built-in demo account accepts any non-empty password.
  password: string | null
}

const SESSION_KEY = 'accessguard_mock_user'
// "Remember me" persistence — a demo HMAC-signed, expiring token (see lib/demoToken.ts).
const REMEMBER_KEY = 'accessguard_remember_me'

const accounts: MockAccount[] = [
  {
    user: { id: 1, username: 'admin', email: 'admin@accessguard.local' },
    password: null,
  },
]

let nextId = 2

const findAccount = (identifier: string): MockAccount | undefined => {
  const normalized = identifier.trim().toLowerCase()
  return accounts.find(
    (account) =>
      account.user.username.toLowerCase() === normalized ||
      account.user.email.toLowerCase() === normalized
  )
}

export type MockAuthResult =
  | { success: true; user: User; error?: never }
  | { success: false; error: string; user?: never }

// Mock login — returns a user object; no cookie or token is created.
export const mockLogin = (credentials: {
  username: string
  password: string
}): MockAuthResult => {
  const account = findAccount(credentials.username)
  if (!account) {
    return { success: false, error: 'Invalid username or password' }
  }

  if (!credentials.password) {
    return { success: false, error: 'Password is required' }
  }

  if (account.password !== null && account.password !== credentials.password) {
    return { success: false, error: 'Invalid username or password' }
  }

  return { success: true, user: account.user }
}

// Mock registration — creates an in-memory account for this page session.
export const mockRegister = (input: {
  username: string
  email: string
  password: string
}): MockAuthResult => {
  const username = input.username.trim()
  const email = input.email.trim().toLowerCase()

  if (username.length < 3) {
    return { success: false, error: 'Username must be at least 3 characters' }
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: 'Enter a valid email address' }
  }
  if (input.password.length < 8) {
    return { success: false, error: 'Password must be at least 8 characters' }
  }
  if (findAccount(username)) {
    return { success: false, error: 'An account with that username already exists' }
  }
  if (findAccount(email)) {
    return { success: false, error: 'An account with that email already exists' }
  }

  const user: User = { id: nextId++, username, email }
  accounts.push({ user, password: input.password })

  return { success: true, user }
}

// Session persistence:
//  - Default: sessionStorage only (this browser tab, cleared when the tab closes).
//  - Remember me: a signed, 30-day demo token in localStorage that is re-verified
//    (signature + expiry) on every load; tampered or expired tokens are dropped.
export const getStoredUser = (): User | null => {
  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY)
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<User>
      if (
        typeof parsed.id !== 'number' ||
        typeof parsed.username !== 'string' ||
        typeof parsed.email !== 'string'
      ) {
        window.sessionStorage.removeItem(SESSION_KEY)
      } else {
        return { id: parsed.id, username: parsed.username, email: parsed.email }
      }
    }

    const remembered = window.localStorage.getItem(REMEMBER_KEY)
    if (remembered) {
      const user = verifyDemoToken(remembered)
      if (user) return user
      // Invalid, tampered, or expired — silently drop the remembered session.
      window.localStorage.removeItem(REMEMBER_KEY)
    }
    return null
  } catch {
    return null
  }
}

export const setStoredUser = (user: User, remember = false) => {
  try {
    if (remember) {
      window.localStorage.setItem(REMEMBER_KEY, createDemoToken(user))
      window.sessionStorage.removeItem(SESSION_KEY)
    } else {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(user))
      window.localStorage.removeItem(REMEMBER_KEY)
    }
  } catch {
    // Storage is optional; auth still works in memory.
  }
}

export const clearStoredUser = () => {
  try {
    window.sessionStorage.removeItem(SESSION_KEY)
    window.localStorage.removeItem(REMEMBER_KEY)
  } catch {
    // Ignore storage errors.
  }
}

export const mockLogout = () => {
  clearStoredUser()
}
