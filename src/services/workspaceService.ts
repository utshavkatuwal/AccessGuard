// src/services/workspaceService.ts
// Clean service adapter boundary between React UI state and data persistence.
// Phase 1 loads development-only mock fixtures; future Phase 2+ swaps these methods to Native Fetch calls against FastAPI.

import {
  initialMockEndpoints,
  initialMockIdentities,
  initialMockProjects,
  initialMockRoles,
  initialMockTestConfig,
} from '@/mock/workspaceData'
import type {
  Endpoint,
  Project,
  RoleDefinition,
  TestConfiguration,
  TestIdentity,
} from '@/types'

export interface ApiClientConfig {
  baseUrl: string
}

const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE_URL ?? ''

export const isBackendConfigured = (): boolean => Boolean(DEFAULT_API_BASE)

/**
 * Placeholder Native Fetch helper prepared for FastAPI backend integration in Phase 2+.
 * Never falls back silently to mock data when a live backend is configured.
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!DEFAULT_API_BASE) {
    throw new Error('Backend API is not connected in Phase 1.')
  }
  const response = await fetch(`${DEFAULT_API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`)
  }
  return (await response.json()) as T
}

export const workspaceMockAdapter = {
  getInitialProjects: (): Project[] => [...initialMockProjects],
  getInitialEndpoints: (): Endpoint[] => [...initialMockEndpoints],
  getInitialRoles: (): RoleDefinition[] => [...initialMockRoles],
  getInitialIdentities: (): TestIdentity[] => [...initialMockIdentities],
  getInitialTestConfiguration: (): TestConfiguration => ({ ...initialMockTestConfig }),
}
