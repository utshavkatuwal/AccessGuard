// src/services/bacService.ts — Broken Access Control engine boundary (Phase 4).
//
// Runs, findings, and target-app credentials live behind this service. The
// engine evaluates authorization behavior server-side; this layer only
// enqueues work, reads results, and manages write-only credentials. A
// credential value goes in once and is never returned by any endpoint —
// the API responds with status metadata only.

import { apiFetch } from '@/config/api'
import type {
  CredentialInput,
  CredentialStatus,
  Finding,
  FindingStatus,
  Page,
  TestRun,
  TestRunDetail,
} from '@/types'

// ── Target-app credentials (write-only) ──────────────────────────────────

/** Current credential state for a test identity — never the value itself. */
export async function getCredential(identityId: string): Promise<CredentialStatus> {
  return apiFetch<CredentialStatus>(`/test-identities/${identityId}/credential`)
}

/** Stores (or replaces) the encrypted credential for a test identity. */
export async function setCredential(
  identityId: string,
  input: CredentialInput
): Promise<CredentialStatus> {
  return apiFetch<CredentialStatus>(`/test-identities/${identityId}/credential`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

/** Removes the stored credential. Identities without credentials never run. */
export async function removeCredential(identityId: string): Promise<void> {
  await apiFetch<void>(`/test-identities/${identityId}/credential`, {
    method: 'DELETE',
  })
}

// ── Test runs ────────────────────────────────────────────────────────────

export interface RunCreateInput {
  name?: string
  targetId: string
  endpointIds: string[]
  identityIds: string[]
  policyIds?: string[]
  policyMode?: 'Owner & Role Matrix' | 'IDOR / BOLA Focus' | 'Vertical Escalation'
  /** Reversible PUT/PATCH probing — off unless explicitly enabled. */
  modificationTesting?: boolean
}

/** User-visible run states that are still being worked on. */
export const ACTIVE_RUN_STATUSES = [
  'pending',
  'validating',
  'running',
] as const

export function isActiveRun(status: TestRun['status']): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(status)
}

/** Run history for one project, or every owned project when omitted. */
export async function listRuns(projectId?: string): Promise<Page<TestRun>> {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''
  return apiFetch<Page<TestRun>>(`/test-runs${query}`)
}

/** Enqueues a run. Validation (authz, scope, credentials) happens server-side;
 *  execution runs in the worker process, never in this request. */
export async function createRun(
  projectId: string,
  input: RunCreateInput
): Promise<TestRun> {
  return apiFetch<TestRun>(`/projects/${projectId}/test-runs`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** Full run detail including every generated test case and its outcome. */
export async function getRun(runId: string): Promise<TestRunDetail> {
  return apiFetch<TestRunDetail>(`/test-runs/${runId}`)
}

/** Requests cancellation. A finished run cannot be cancelled (409). */
export async function cancelRun(runId: string): Promise<TestRun> {
  return apiFetch<TestRun>(`/test-runs/${runId}/cancel`, { method: 'POST' })
}

// ── Resource ownership (explicit declarations) ──────────────────────────

export interface OwnershipInput {
  resourceClass: string
  resourceIdentifier: string
  ownerIdentityId: string
  parameterName?: string
  allowModification?: boolean
}

export interface OwnershipRecord extends OwnershipInput {
  id: string
  projectId: string
  createdAt: string
  updatedAt: string
}

/** Explicit owner declarations — the engine never infers ownership. */
export async function listOwnership(
  projectId: string
): Promise<Page<OwnershipRecord>> {
  return apiFetch<Page<OwnershipRecord>>(
    `/projects/${projectId}/resource-ownership`
  )
}

export async function createOwnership(
  projectId: string,
  input: OwnershipInput
): Promise<OwnershipRecord> {
  return apiFetch<OwnershipRecord>(
    `/projects/${projectId}/resource-ownership`,
    { method: 'POST', body: JSON.stringify(input) }
  )
}

export async function removeOwnership(recordId: string): Promise<void> {
  await apiFetch<void>(`/resource-ownership/${recordId}`, { method: 'DELETE' })
}

// ── Authorization policies (expected behavior) ──────────────────────────

export type RuleKind = 'object_access' | 'function_access'

export interface RuleInput {
  ruleKind: RuleKind
  subjectType?: 'any' | 'identity' | 'role'
  subjectId?: string
  effect?: 'allow' | 'deny'
  requiredRoleId?: string
  method?: string
  pathPattern?: string
  resourceClass?: string
  priority?: number
}

export interface PolicyRule extends RuleInput {
  id: string
  policyId: string
}

export interface AuthorizationPolicy {
  id: string
  projectId: string
  name: string
  description: string
  mode: string
  enabled: boolean
  rules: PolicyRule[]
  createdAt: string
  updatedAt: string
}

export async function listPolicies(
  projectId: string
): Promise<Page<AuthorizationPolicy>> {
  return apiFetch<Page<AuthorizationPolicy>>(
    `/projects/${projectId}/authorization-policies`
  )
}

export async function createPolicy(
  projectId: string,
  input: { name: string; mode?: string; rules?: RuleInput[] }
): Promise<AuthorizationPolicy> {
  return apiFetch<AuthorizationPolicy>(
    `/projects/${projectId}/authorization-policies`,
    { method: 'POST', body: JSON.stringify(input) }
  )
}

export async function addRule(
  policyId: string,
  input: RuleInput
): Promise<PolicyRule> {
  return apiFetch<PolicyRule>(`/authorization-policies/${policyId}/rules`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function removeRule(ruleId: string): Promise<void> {
  await apiFetch<void>(`/authorization-policy-rules/${ruleId}`, {
    method: 'DELETE',
  })
}

// ── Findings ─────────────────────────────────────────────────────────────

export interface FindingListParams {
  projectId?: string
  status?: FindingStatus
}

/** Confirmed findings only — severity exists exclusively on confirmed records. */
export async function listFindings(
  params: FindingListParams = {}
): Promise<Page<Finding>> {
  const query = new URLSearchParams()
  if (params.projectId) query.set('projectId', params.projectId)
  if (params.status) query.set('status', params.status)
  const suffix = query.toString()
  return apiFetch<Page<Finding>>(`/findings${suffix ? `?${suffix}` : ''}`)
}

export async function getFinding(findingId: string): Promise<Finding> {
  return apiFetch<Finding>(`/findings/${findingId}`)
}

/** Audited triage: open → confirmed / accepted risk / resolved / false positive. */
export async function updateFindingStatus(
  findingId: string,
  status: FindingStatus,
  note = ''
): Promise<Finding> {
  return apiFetch<Finding>(`/findings/${findingId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, note }),
  })
}
