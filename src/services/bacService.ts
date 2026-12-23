// src/services/bacService.ts — Broken Access Control engine boundary (Phase 4).
//
// Runs, findings, and target-app credentials live behind this service. The
// engine evaluates authorization behavior server-side; this layer only
// enqueues work, reads results, and manages write-only credentials. A
// credential value goes in once and is never returned by any endpoint —
// the API responds with status metadata only.

import { ApiError, apiFetch } from '@/config/api'
import type {
  AnalyticsSummary,
  CorrelationCandidate,
  CredentialInput,
  CredentialStatus,
  Finding,
  FindingHistoryEvent,
  FindingStatus,
  Page,
  ReportFormat,
  ReportType,
  RetestRecord,
  RunComparison,
  SecurityReport,
  SecurityReportDetail,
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
  page?: number
  pageSize?: number
}

/** Confirmed findings only — severity exists exclusively on confirmed records. */
export async function listFindings(
  params: FindingListParams = {}
): Promise<Page<Finding>> {
  const query = new URLSearchParams()
  if (params.projectId) query.set('projectId', params.projectId)
  if (params.status) query.set('status', params.status)
  if (params.page) query.set('page', String(params.page))
  if (params.pageSize) query.set('pageSize', String(params.pageSize))
  const suffix = query.toString()
  return apiFetch<Page<Finding>>(`/findings${suffix ? `?${suffix}` : ''}`)
}

export async function getFinding(findingId: string): Promise<Finding> {
  return apiFetch<Finding>(`/findings/${findingId}`)
}

/** Audited triage: open → confirmed / in remediation / accepted risk / resolved / false positive. */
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

// ── Finding workflow (Phase 5) ───────────────────────────────────────────

/** Append-only workflow history: status, assignment, severity, notes. */
export async function listFindingHistory(
  findingId: string
): Promise<FindingHistoryEvent[]> {
  return apiFetch<FindingHistoryEvent[]>(`/findings/${findingId}/history`)
}

/** Assignment — null unassigns; only the project owner can be assigned. */
export async function assignFinding(
  findingId: string,
  assigneeId: string | null
): Promise<Finding> {
  return apiFetch<Finding>(`/findings/${findingId}/assign`, {
    method: 'PUT',
    body: JSON.stringify({ assigneeId }),
  })
}

/** Free-text remediation note, recorded in the workflow history. */
export async function addFindingNote(
  findingId: string,
  note: string
): Promise<FindingHistoryEvent> {
  return apiFetch<FindingHistoryEvent>(`/findings/${findingId}/notes`, {
    method: 'POST',
    body: JSON.stringify({ note }),
  })
}

/** Audited severity override — the machine value is never rewritten. */
export async function overrideFindingSeverity(
  findingId: string,
  severity: string,
  justification: string
): Promise<Finding> {
  return apiFetch<Finding>(`/findings/${findingId}/severity-override`, {
    method: 'PUT',
    body: JSON.stringify({ severity, justification }),
  })
}

/** User-authored business impact; empty string clears it back to unavailable. */
export async function setBusinessImpact(
  findingId: string,
  businessImpact: string
): Promise<Finding> {
  return apiFetch<Finding>(`/findings/${findingId}/business-impact`, {
    method: 'PUT',
    body: JSON.stringify({ businessImpact }),
  })
}

// ── Correlation review (Phase 5) ─────────────────────────────────────────

/** Duplicate candidates — computed live; only a reviewer's decision persists. */
export async function correlationCandidates(
  projectId: string
): Promise<CorrelationCandidate[]> {
  return apiFetch<CorrelationCandidate[]>(
    `/findings/correlations?projectId=${encodeURIComponent(projectId)}`
  )
}

export async function decideCorrelation(input: {
  projectId: string
  canonicalId: string
  duplicateId: string
  decision: 'merge' | 'reject'
  note?: string
}): Promise<{ id: string; state: string }> {
  const { projectId, ...body } = input
  return apiFetch<{ id: string; state: string }>(
    `/findings/correlations/decision?projectId=${encodeURIComponent(projectId)}`,
    { method: 'POST', body: JSON.stringify(body) }
  )
}

// ── Retesting (Phase 5) ──────────────────────────────────────────────────

/** Queues a scoped Phase 4 re-run for one finding (executed by the worker). */
export async function requestRetest(findingId: string): Promise<RetestRecord> {
  return apiFetch<RetestRecord>(`/findings/${findingId}/retest`, {
    method: 'POST',
  })
}

export async function listRetests(findingId: string): Promise<RetestRecord[]> {
  return apiFetch<RetestRecord[]>(`/findings/${findingId}/retests`)
}

// ── Analytics & comparison (Phase 5) ─────────────────────────────────────

export async function analyticsSummary(
  projectId: string
): Promise<AnalyticsSummary> {
  return apiFetch<AnalyticsSummary>(
    `/projects/${projectId}/analytics/summary`
  )
}

export async function runComparison(
  projectId: string,
  runA: string,
  runB: string
): Promise<RunComparison> {
  return apiFetch<RunComparison>(
    `/projects/${projectId}/analytics/comparison` +
      `?runA=${encodeURIComponent(runA)}&runB=${encodeURIComponent(runB)}`
  )
}

// ── Security reports (Phase 5) ───────────────────────────────────────────

export interface ReportCreateInput {
  reportType: ReportType
  title?: string
  runIds: string[]
}

export async function listReports(
  projectId: string,
  page = 1,
  pageSize = 25
): Promise<Page<SecurityReport>> {
  return apiFetch<Page<SecurityReport>>(
    `/projects/${projectId}/reports?page=${page}&pageSize=${pageSize}`
  )
}

export async function createReport(
  projectId: string,
  input: ReportCreateInput
): Promise<SecurityReport> {
  return apiFetch<SecurityReport>(`/projects/${projectId}/reports`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** Full report detail including the immutable rendering snapshot. */
export async function getReport(reportId: string): Promise<SecurityReportDetail> {
  return apiFetch<SecurityReportDetail>(`/reports/${reportId}`)
}

/** New version (v+1) from current data; earlier artifacts stay untouched. */
export async function regenerateReport(
  reportId: string
): Promise<SecurityReport> {
  return apiFetch<SecurityReport>(`/reports/${reportId}/regenerate`, {
    method: 'POST',
  })
}

/**
 * Downloads an artifact through the owner-checked API endpoint (there is
 * no public report directory). Streams to a blob and triggers a save.
 */
export async function downloadReport(
  reportId: string,
  format: ReportFormat
): Promise<void> {
  const base = import.meta.env.VITE_API_BASE_URL ?? ''
  const response = await fetch(
    `${base}/reports/${reportId}/download?fmt=${format}`,
    { credentials: 'include' }
  )
  if (!response.ok) {
    throw new ApiError(
      response.status,
      'download_failed',
      `The ${format.toUpperCase()} download could not be retrieved (${response.status}).`
    )
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `accessguard-report-${reportId}.${format}`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
