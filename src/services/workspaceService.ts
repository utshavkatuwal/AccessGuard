// src/services/workspaceService.ts — Workspace data boundary.
//
// Phase 2 replaces these initial-state helpers with fetch calls against the
// FastAPI API (see src/config/api.ts). Until then the workspace starts
// genuinely empty: there are no fixtures, no seed records, and nothing falls
// back to sample data when a request fails.

import type {
  Project,
  TestConfiguration,
  TestIdentity,
} from '@/types'

export interface WorkspaceSnapshot {
  projects: Project[]
  identities: TestIdentity[]
  testConfiguration: TestConfiguration
}

/** Blank policy configuration — no target, no paths, no subjects selected. */
export const EMPTY_TEST_CONFIGURATION: TestConfiguration = {
  projectId: null,
  authorizedTargetUrl: '',
  targetScope: 'Strict Host',
  allowedPaths: '',
  excludedPaths: '',
  selectedIdentityIds: [],
  selectedRoleIds: [],
  selectedEndpointIds: [],
  policyMode: 'Owner & Role Matrix',
  requireExplicitConfirmation: false,
  updatedAt: '',
}

/** A fresh, empty workspace: what the application holds before any data exists. */
export const createEmptyWorkspace = (): WorkspaceSnapshot => ({
  projects: [],
  identities: [],
  testConfiguration: { ...EMPTY_TEST_CONFIGURATION },
})
