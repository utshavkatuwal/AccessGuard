// Shared TypeScript contracts for AccessGuard application entities and the
// Phase 2 FastAPI integration. IDs are UUID strings issued by the backend.

export type User = {
  id: string
  username: string
  email: string
}

export type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'OPTIONS'
  | 'HEAD'
  | 'TRACE'

// ── Endpoint discovery (Phase 3) ──────────────────────────────────────────
// Contracts for the server-paginated, project-scoped endpoint inventory.
// IDs are UUID strings issued by the backend.

export type EndpointCategory =
  | 'authentication'
  | 'user_management'
  | 'resource_management'
  | 'administrative'
  | 'file_operations'
  | 'other'

export type DiscoverySource = 'openapi_import' | 'manual'
export type AuthFilter = 'required' | 'optional' | 'none'
export type EndpointSortField =
  | 'path'
  | 'method'
  | 'category'
  | 'summary'
  | 'createdAt'
  | 'updatedAt'
export type SortOrder = 'asc' | 'desc'

/** Authentication metadata extracted from a specification operation. */
export interface EndpointSecurity {
  required: string[]
  optional: string[]
  inherited: boolean
}

export type JsonSchema = Record<string, unknown>

export interface EndpointParameter {
  name: string
  in: string
  required?: boolean
  description?: string
  deprecated?: boolean
  schema?: JsonSchema
}

export interface EndpointRequestBody {
  required?: boolean
  content: Record<string, JsonSchema>
}

export interface EndpointResponse {
  description?: string
  content?: Record<string, JsonSchema>
}

/** Inventory-list row — deliberately excludes bulky request/response bodies. */
export interface EndpointSummary {
  id: string
  projectId: string
  specificationId: string | null
  method: HttpMethod
  path: string
  operationId: string | null
  summary: string
  category: EndpointCategory
  tags: string[]
  security: EndpointSecurity
  deprecated: boolean
  discoverySource: DiscoverySource
  updatedAt: string
}

/** Full detail record for the endpoint drawer. */
export interface EndpointDetail extends EndpointSummary {
  description: string
  parameters: EndpointParameter[]
  requestBody: EndpointRequestBody | null
  responses: Record<string, EndpointResponse>
  createdAt: string
}

export interface EndpointInventorySummary {
  total: number
  byMethod: Record<string, number>
  byCategory: Record<string, number>
}

// ── API specification import (Phase 3) ────────────────────────────────────

export interface SecurityScheme {
  key: string
  type: string
  scheme: string
  location: string
  parameterName: string
}

export interface SkippedOperation {
  path: string
  method: string
  reason: string
}

/** Validation result + import preview. Never persisted on its own. */
export interface SpecPreview {
  valid: boolean
  title: string
  documentVersion: string
  specVersion: string
  specFormat: string
  pathsCount: number
  operationsCount: number
  methods: string[]
  tags: string[]
  securitySchemes: SecurityScheme[]
  warnings: string[]
  skipped: SkippedOperation[]
  errors: string[]
  duplicateContentHash: boolean
}

export interface SpecificationRecord {
  id: string
  projectId: string
  originalFilename: string
  specVersion: string
  specFormat: string
  specTitle: string
  importStatus: string
  contentHash: string
  operationCount: number
  endpointCount: number
  importedAt: string
  createdBy: string | null
}

/** Transactional outcome of a confirmed import. */
export interface ImportSummary {
  specification: SpecificationRecord
  totalOperations: number
  new: number
  updated: number
  unchanged: number
  skipped: SkippedOperation[]
  warnings: string[]
}

export type Page<T> = { items: T[]; total: number }

export interface Project {
  id: string
  name: string
  description: string
  targetUrl: string | null
  environment: 'Development' | 'Staging' | 'Sandbox'
  scopeSummary: string
  createdAt: string
}

export interface RoleDefinition {
  id: string
  projectId: string
  name: string
  privilegeLevel: 'Low' | 'Standard' | 'Elevated' | 'Admin'
  description: string
  permissionsSummary: string
}

export interface TestIdentity {
  id: string
  projectId: string
  name: string
  email: string
  roleId: string
  authHeaderType: 'Bearer JWT' | 'Session Cookie' | 'API Key'
  subjectIdentifier: string
  notes: string
}

export interface TestConfiguration {
  projectId: string | null
  authorizedTargetUrl: string
  targetScope: 'Strict Host' | 'Path Prefix' | 'Explicit Allowlist'
  allowedPaths: string
  excludedPaths: string
  selectedIdentityIds: string[]
  selectedRoleIds: string[]
  selectedEndpointIds: string[]
  policyMode: 'Owner & Role Matrix' | 'IDOR / BOLA Focus' | 'Vertical Escalation'
  requireExplicitConfirmation: boolean
  updatedAt: string
}

// ── Phase 4: Broken Access Control testing engine ────────────────────────

export type TestRunStatus =
  | 'pending'
  | 'validating'
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'failed'
  | 'cancelled'

export interface TestRunCounts {
  allowed?: number
  denied?: number
  confirmed?: number
  potential?: number
  inconclusive?: number
  errors?: number
  total?: number
}

export interface TestRun {
  id: string
  projectId: string
  name: string
  status: TestRunStatus
  policyMode: string
  configSnapshot: Record<string, unknown> & {
    targetBaseUrl?: string
    modificationTesting?: boolean
  }
  casesTotal: number
  casesCompleted: number
  counts: TestRunCounts
  cancelRequested: boolean
  error: string
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface TestCaseRecord {
  id: string
  method: string
  path: string
  caseType: string
  expected: string
  control: boolean
  status: string
  outcome: string
  detail: Record<string, unknown>
}

export interface TestRunDetail extends TestRun {
  cases: TestCaseRecord[]
}

export type FindingStatus =
  | 'open'
  | 'confirmed'
  | 'accepted_risk'
  | 'resolved'
  | 'false_positive'

export interface Finding {
  id: string
  projectId: string
  runId: string | null
  caseId: string | null
  method: string
  path: string
  findingType: string
  title: string
  description: string
  resourceClass: string
  resourceIdentifier: string
  expectedBehavior: string
  observedBehavior: string
  evidence: Record<string, unknown>
  confidence: string
  severity: string | null
  status: FindingStatus
  remediation: string
  firstDetectedAt: string
  lastObservedAt: string
}

export type CredentialAuthType = 'bearer' | 'cookie' | 'basic' | 'custom_header'

/** Write-only credential state: the value is never returned by the API. */
export interface CredentialStatus {
  identityId: string
  authType: string
  configured: boolean
  displayHint: string
  updatedAt: string | null
}

export interface CredentialInput {
  authType: CredentialAuthType
  token?: string
  name?: string
  value?: string
  username?: string
  password?: string
}

export interface WorkspacePreferences {
  compactTables: boolean
  /** Project selected on the Endpoints page — restored across sessions. */
  endpointsProjectId?: string | null
}
