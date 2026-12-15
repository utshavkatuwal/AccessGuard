// src/mock/auth.ts — DEVELOPMENT-ONLY in-memory mock authentication
// Import conditionally: import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCK

export type { User } from '@/types'

// In-memory user store (lost on page refresh — acceptable for Phase 1 dev)
const mockUsers: Record<string, User> = {
  admin: { id: 1, username: 'admin', email: 'admin@accessguard.local' },
}

// Mock login — does NOT set HttpOnly cookies or tokens in browser storage
// Returns user object on success, error string on failure
export const mockLogin = (credentials: { username: string; password: string }) => {
  const user = mockUsers[credentials.username]
  if (!user) return { error: 'Invalid credentials' }
  // Simulate a successful login — return user, no token storage
  return { user, success: true }
}

// Mock logout — no-op in frontend (session managed by server)
// In Phase 1, simply clears local client state
export const mockLogout = () => {}

// Get current user from sessionStorage (development only)
export const getStoredUser = (): User | null => {
  try {
    const stored = sessionStorage.getItem('accessguard_mock_user')
    return stored ? JSON.parse(stored) : null
  } catch {
    return null
  }
}

// Store user in sessionStorage (development only)
export const setStoredUser = (user: User) => {
  sessionStorage.setItem('accessguard_mock_user', JSON.stringify(user))
}