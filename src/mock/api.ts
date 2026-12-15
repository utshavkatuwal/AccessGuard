// src/mock/api.ts — Development-only mock API adapter
// Guarded by: import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCK
// Never used in production builds — Vite strips import.meta.env.DEV in build mode

import type { User } from '@/types'

// Mock endpoint data — clearly labelled as development data
export const mockEndpoints = [
  {
    id: 1,
    method: 'GET',
    path: '/api/users',
    risk: 'MEDIUM',
    auth: 'Bearer Token',
    description: 'Development mock endpoint — connect to backend for real data',
  },
  {
    id: 2,
    method: 'POST',
    path: '/api/login',
    risk: 'LOW',
    auth: 'Credentials',
    description: 'Development mock endpoint — connect to backend for real data',
  },
]

// Mock user data
export const mockUser: User = {
  id: 1,
  username: 'developer',
  email: 'dev@accessguard.local',
}