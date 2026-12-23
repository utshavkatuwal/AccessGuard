// src/services/targetsService.ts — Authorized target configuration.
// Phase 2 stores configuration only; no request is ever sent to these URLs.

import { apiFetch } from '@/config/api'

export type TargetInput = {
  targetName: string
  baseUrl: string
  description?: string
  targetScope: 'Strict Host' | 'Path Prefix' | 'Explicit Allowlist'
  allowedPaths?: string
  excludedPaths?: string
  /**
   * Per-target half of the two-layer local-target exception. Only meaningful
   * for loopback/private hosts, and only when the operator also allowlists
   * the exact host:port. Omitting the key never revokes an approval.
   */
  localTargetApproved?: boolean
}

export type AuthorizedTarget = TargetInput & {
  id: string
  projectId: string
  createdAt: string
  updatedAt: string
}

type Page<T> = { items: T[]; total: number }

export async function listForProject(projectId: string): Promise<AuthorizedTarget[]> {
  const page = await apiFetch<Page<AuthorizedTarget>>(
    `/projects/${projectId}/targets`
  )
  return page.items
}

/** Creates the single target configuration the Test Configuration page edits. */
export async function upsert(
  projectId: string,
  input: TargetInput
): Promise<AuthorizedTarget> {
  return apiFetch<AuthorizedTarget>(`/projects/${projectId}/target`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

export async function remove(id: string): Promise<void> {
  await apiFetch<void>(`/targets/${id}`, { method: 'DELETE' })
}
