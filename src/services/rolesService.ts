// src/services/rolesService.ts — Target-application role definitions.
// These describe the application UNDER TEST, not AccessGuard permissions.

import { apiFetch } from '@/config/api'
import type { RoleDefinition } from '@/types'

type Page<T> = { items: T[]; total: number }

/** All roles across the signed-in user's projects (seeded per project). */
export async function list(): Promise<RoleDefinition[]> {
  const page = await apiFetch<Page<RoleDefinition>>('/roles')
  return page.items
}
