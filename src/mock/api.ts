// src/mock/api.ts — Development-only mock API adapter.
// Re-exports cleanly typed sample datasets so future FastAPI fetch services stay isolated from mock fixtures.

import type { User } from '@/types'
import { initialMockEndpoints } from './workspaceData'

export const mockEndpoints = initialMockEndpoints

export const mockUser: User = {
  id: 1,
  username: 'admin',
  email: 'admin@accessguard.local',
}
