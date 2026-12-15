// Shared TypeScript contracts for AccessGuard Phase 1 mock state and future FastAPI integration.

export type User = {
  id: number
  username: string
  email: string
}

export type AuthState = {
  isAuthenticated: boolean
  user: User | null
  login: (credentials: { username: string; password: string }) => Promise<{
    success: boolean
    error?: string
    user?: User
  }>
  logout: () => void
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH'

export interface Project {
  id: number
  name: string
  description: string
  targetUrl: string
  environment: 'Development' | 'Staging' | 'Sandbox'
  scopeSummary: string
  createdAt: string
  isMock: true
}

export interface Endpoint {
  id: number
  projectId: number
  method: HttpMethod
  path: string
  risk: RiskLevel
  auth: string
  description: string
  ownershipRule: string
  isMock: true
}

export interface RoleDefinition {
  id: string
  name: string
  privilegeLevel: 'Low' | 'Standard' | 'Elevated' | 'Admin'
  description: string
  permissionsSummary: string
  isMock: true
}

export interface TestIdentity {
  id: number
  name: string
  email: string
  roleId: string
  authHeaderType: 'Bearer JWT' | 'Session Cookie' | 'API Key'
  subjectIdentifier: string
  notes: string
  isMock: true
}

export interface TestConfiguration {
  projectId: number | null
  authorizedTargetUrl: string
  targetScope: 'Strict Host' | 'Path Prefix' | 'Explicit Allowlist'
  allowedPaths: string
  excludedPaths: string
  selectedIdentityIds: number[]
  selectedRoleIds: string[]
  policyMode: 'Owner & Role Matrix' | 'IDOR / BOLA Focus' | 'Vertical Escalation'
  requireExplicitConfirmation: boolean
  updatedAt: string
}

export interface WorkspacePreferences {
  compactTables: boolean
  showMockBadges: boolean
}
