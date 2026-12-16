import { createContext, useContext, useState, ReactNode } from 'react'
import type { User } from '@/types'
import {
  getStoredUser,
  mockLogin,
  mockLogout,
  mockRegister,
  setStoredUser,
} from '@/mock/auth'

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

interface AuthContextType {
  user: User | null
  login: (
    credentials: { username: string; password: string },
    options?: { remember?: boolean }
  ) => Promise<AuthResult>
  register: (input: RegisterInput) => Promise<AuthResult>
  logout: () => void
  isAuthenticated: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(() => getStoredUser())

  const login = async (
    credentials: { username: string; password: string },
    options?: { remember?: boolean }
  ): Promise<AuthResult> => {
    const result = mockLogin(credentials)
    if (result.success) {
      setStoredUser(result.user, options?.remember ?? false)
      setUser(result.user)
      return { success: true, user: result.user }
    }
    return { success: false, error: result.error }
  }

  const register = async (input: RegisterInput): Promise<AuthResult> => {
    const result = mockRegister(input)
    if (result.success) {
      return { success: true, user: result.user }
    }
    return { success: false, error: result.error }
  }

  const logout = () => {
    mockLogout()
    setUser(null)
  }

  return (
    <AuthContext.Provider
      value={{ user, login, register, logout, isAuthenticated: user !== null }}
    >
      {children}
    </AuthContext.Provider>
  )
}
