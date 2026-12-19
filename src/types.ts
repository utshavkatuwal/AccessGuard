// Shared TypeScript contracts for AccessGuard application entities and the
// Phase 2 FastAPI integration. IDs are UUID strings issued by the backend.

export type User = {
  id: string
  username: string
  email: string
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH'

export interface Project {
  id: string
  name: string
  description: string
  targetUrl: string | null
  environment: 'Development' | 'Staging' | 'Sandbox'
  scopeSummary: string
  createdAt: string
}

export interface Endpoint {
  id: number
  projectId: string
  method: HttpMethod
  path: string
  risk: RiskLevel
  auth: string
  description: string
  ownershipRule: string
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
  policyMode: 'Owner & Role Matrix' | 'IDOR / BOLA Focus' | 'Vertical Escalation'
  requireExplicitConfirmation: boolean
  updatedAt: string
}

export interface WorkspacePreferences {
  compactTables: boolean
}
