// TypeScript types shared across the application
// Used by both mock data and (future) FastAPI integration

export type User = {
  id: number
  username: string
  email: string
}

export type Endpoint = {
  id: number
  method: string
  path: string
  risk: 'LOW' | 'MEDIUM' | 'HIGH'
  auth: string
}

// Mock authentication types
export type AuthState = {
  isAuthenticated: boolean
  user: User | null
  login: (credentials: { username: string; password: string }) => Promise<{ success: boolean; error?: string; user?: User }>
  logout: () => void
}