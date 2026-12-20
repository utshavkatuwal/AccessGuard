import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react'
import type { User } from '@/types'
import * as authService from '@/services/authService'

interface AuthResult {
  success: boolean
  error?: string
  user?: User
}

interface RegisterInput {
  username: string
  email: string
  password: string
}

/** checking = session restore in flight; no redirect decisions yet. */
export type AuthStatus = 'checking' | 'authenticated' | 'anonymous'

interface AuthContextType {
  user: User | null
  status: AuthStatus
  login: (credentials: {
    username: string
    password: string
  }) => Promise<AuthResult>
  register: (input: RegisterInput) => Promise<AuthResult>
  logout: () => Promise<void>
  /**
   * The server rejected the session (401): clear local state immediately.
   * No network call — there is nothing left to revoke, and the route guard
   * sends the user back to sign in.
   */
  endSession: () => void
  isAuthenticated: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

// All authentication happens on the backend. This provider bootstraps the
// session from the HttpOnly cookie via GET /auth/me, then forwards attempts
// to the auth service; it never validates credentials itself.
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState<AuthStatus>('checking')

  useEffect(() => {
    let cancelled = false
    authService
      .me()
      .then((restored) => {
        if (cancelled) return
        setUser(restored)
        setStatus(restored ? 'authenticated' : 'anonymous')
      })
      .catch(() => {
        // Backend unreachable or errored: treat as signed out. The login
        // page surfaces the connection problem through its own states.
        if (cancelled) return
        setUser(null)
        setStatus('anonymous')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const login = async (credentials: {
    username: string
    password: string
  }): Promise<AuthResult> => {
    try {
      const signedIn = await authService.login(credentials)
      setUser(signedIn)
      setStatus('authenticated')
      return { success: true, user: signedIn }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Unable to sign in right now. Please try again.',
      }
    }
  }

  const register = async (input: RegisterInput): Promise<AuthResult> => {
    try {
      const created = await authService.register(input)
      return { success: true, user: created }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Unable to create account right now. Please try again.',
      }
    }
  }

  const logout = async (): Promise<void> => {
    try {
      await authService.logout()
    } catch {
      // Session may already be gone server-side; clear local state regardless.
    }
    setUser(null)
    setStatus('anonymous')
  }

  const endSession = useCallback(() => {
    setUser(null)
    setStatus('anonymous')
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        status,
        login,
        register,
        logout,
        endSession,
        isAuthenticated: status === 'authenticated' && user !== null,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
