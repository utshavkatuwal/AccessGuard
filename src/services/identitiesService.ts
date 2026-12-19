// src/services/identitiesService.ts — Test identities (accounts belonging to
// the application under test — never AccessGuard login accounts).

import { apiFetch } from '@/config/api'
import type { TestIdentity } from '@/types'

export type TestIdentityInput = {
  name: string
  email: string
  roleId: string
  authHeaderType: TestIdentity['authHeaderType']
  subjectIdentifier: string
  notes: string
}

type Page<T> = { items: T[]; total: number }

/** All identities across the signed-in user's projects. */
export async function list(): Promise<TestIdentity[]> {
  const page = await apiFetch<Page<TestIdentity>>('/test-identities')
  return page.items
}

export async function create(
  projectId: string,
  input: TestIdentityInput
): Promise<TestIdentity> {
  return apiFetch<TestIdentity>(`/projects/${projectId}/test-identities`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function update(
  id: string,
  input: Partial<TestIdentityInput>
): Promise<TestIdentity> {
  return apiFetch<TestIdentity>(`/test-identities/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export async function remove(id: string): Promise<void> {
  await apiFetch<void>(`/test-identities/${id}`, { method: 'DELETE' })
}
