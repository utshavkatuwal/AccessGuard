// src/mock/workspaceData.ts — Development-only sample records for Phase 1 UI foundations.
// Every record is explicitly marked `isMock: true`. None represent real scan discoveries or findings.

import type {
  Endpoint,
  Project,
  RoleDefinition,
  TestConfiguration,
  TestIdentity,
} from '@/types'

export const initialMockProjects: Project[] = [
  {
    id: 1,
    name: 'Example Retail API',
    description: 'Sample workspace target used to preview project and scope configuration.',
    targetUrl: 'https://sandbox-api.example.invalid',
    environment: 'Sandbox',
    scopeSummary: '/api/v1/* (read-only Phase 1 configuration preview)',
    createdAt: '2026-12-01T09:00:00Z',
    isMock: true,
  },
]

export const initialMockEndpoints: Endpoint[] = [
  {
    id: 1,
    projectId: 1,
    method: 'GET',
    path: '/api/v1/users',
    risk: 'MEDIUM',
    auth: 'Bearer JWT',
    description: 'Development sample endpoint — lists directory records requiring admin scope.',
    ownershipRule: 'role === "admin"',
    isMock: true,
  },
  {
    id: 2,
    projectId: 1,
    method: 'GET',
    path: '/api/v1/orders/{orderId}',
    risk: 'HIGH',
    auth: 'Bearer JWT',
    description: 'Development sample endpoint — candidate for BOLA / object ownership verification.',
    ownershipRule: 'order.owner_id === subject.id',
    isMock: true,
  },
  {
    id: 3,
    projectId: 1,
    method: 'POST',
    path: '/api/v1/auth/login',
    risk: 'LOW',
    auth: 'Public Credentials',
    description: 'Development sample endpoint — authentication entry point.',
    ownershipRule: 'public (rate-limited)',
    isMock: true,
  },
  {
    id: 4,
    projectId: 1,
    method: 'PATCH',
    path: '/api/v1/users/{userId}/profile',
    risk: 'HIGH',
    auth: 'Session Cookie',
    description: 'Development sample endpoint — candidate for horizontal privilege escalation checks.',
    ownershipRule: 'params.userId === subject.id',
    isMock: true,
  },
  {
    id: 5,
    projectId: 1,
    method: 'DELETE',
    path: '/api/v1/admin/roles/{roleId}',
    risk: 'HIGH',
    auth: 'Bearer JWT',
    description: 'Development sample endpoint — candidate for vertical privilege escalation checks.',
    ownershipRule: 'role === "administrator"',
    isMock: true,
  },
]

export const initialMockRoles: RoleDefinition[] = [
  {
    id: 'member',
    name: 'Standard Member',
    privilegeLevel: 'Standard',
    description: 'Authenticated user restricted to self-owned resources.',
    permissionsSummary: 'read:own_orders, update:own_profile',
    isMock: true,
  },
  {
    id: 'auditor',
    name: 'Read-Only Auditor',
    privilegeLevel: 'Elevated',
    description: 'Inspection role without write or destructive privileges.',
    permissionsSummary: 'read:audit_logs, read:reports',
    isMock: true,
  },
  {
    id: 'administrator',
    name: 'Administrator',
    privilegeLevel: 'Admin',
    description: 'Privileged operator role for administrative control plane routes.',
    permissionsSummary: 'manage:users, manage:roles, read:all_resources',
    isMock: true,
  },
]

export const initialMockIdentities: TestIdentity[] = [
  {
    id: 1,
    name: 'Alice',
    email: 'alice@example.invalid',
    roleId: 'member',
    authHeaderType: 'Bearer JWT',
    subjectIdentifier: 'usr_alice_101',
    notes: 'Sample primary non-privileged test subject (owner of sample order #412).',
    isMock: true,
  },
  {
    id: 2,
    name: 'Bob',
    email: 'bob@example.invalid',
    roleId: 'member',
    authHeaderType: 'Bearer JWT',
    subjectIdentifier: 'usr_bob_102',
    notes: 'Sample peer test subject used to verify horizontal isolation against Alice.',
    isMock: true,
  },
  {
    id: 3,
    name: 'Administrator',
    email: 'admin-test@example.invalid',
    roleId: 'administrator',
    authHeaderType: 'Bearer JWT',
    subjectIdentifier: 'usr_admin_001',
    notes: 'Sample elevated test identity used to check vertical authorization boundaries.',
    isMock: true,
  },
]

export const initialMockTestConfig: TestConfiguration = {
  projectId: 1,
  authorizedTargetUrl: 'https://sandbox-api.example.invalid',
  targetScope: 'Path Prefix',
  allowedPaths: '/api/v1/users\n/api/v1/orders/*',
  excludedPaths: '/api/v1/auth/logout\n/health',
  selectedIdentityIds: [1, 2, 3],
  selectedRoleIds: ['member', 'administrator'],
  policyMode: 'Owner & Role Matrix',
  requireExplicitConfirmation: true,
  updatedAt: '2026-12-01T09:00:00Z',
}
