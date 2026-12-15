// src/mock/auth.ts — DEVELOPMENT-ONLY in-memory mock authentication.
// There is no backend, no token, and no real credential verification in Phase 1.

import type { User } from '@/types'

interface MockAccount {
  user: User
  // null means the built-in demo account accepts any non-empty password.
  password: string | null
}

const SESSION_KEY = 'accessguard_mock_user'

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

// Session persistence is limited to this browser tab and cleared on logout.
export const getStoredUser = (): User | null => {
  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY)
    if (!stored) return null
    const parsed = JSON.parse(stored) as Partial<User>
    if (
      typeof parsed.id !== 'number' ||
      typeof parsed.username !== 'string' ||
      typeof parsed.email !== 'string'
    ) {
      window.sessionStorage.removeItem(SESSION_KEY)
      return null
    }
    return { id: parsed.id, username: parsed.username, email: parsed.email }
  } catch {
    return null
  }
}

export const setStoredUser = (user: User) => {
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(user))
  } catch {
    // Session storage is optional; auth still works in memory.
  }
}

export const clearStoredUser = () => {
  try {
    window.sessionStorage.removeItem(SESSION_KEY)
  } catch {
    // Ignore storage errors.
  }
}

export const mockLogout = () => {
  clearStoredUser()
}
