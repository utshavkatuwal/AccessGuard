import React, { createContext, useCallback, useContext, useState } from 'react'
import { workspaceMockAdapter } from '@/services/workspaceService'
import type {
  Endpoint,
  Project,
  RoleDefinition,
  TestConfiguration,
  TestIdentity,
  WorkspacePreferences,
} from '@/types'

const PREFERENCES_KEY = 'accessguard-workspace-preferences'

const readPreferences = (): WorkspacePreferences => {
  try {
    const raw = window.localStorage.getItem(PREFERENCES_KEY)
    if (!raw) return { compactTables: false, showMockBadges: true }
    const parsed = JSON.parse(raw) as Partial<WorkspacePreferences>
    return {
      compactTables: Boolean(parsed.compactTables),
      showMockBadges: parsed.showMockBadges !== false,
    }
  } catch {
    return { compactTables: false, showMockBadges: true }
  }
}

interface WorkspaceContextValue {
  projects: Project[]
  endpoints: Endpoint[]
  roles: RoleDefinition[]
  identities: TestIdentity[]
  testConfig: TestConfiguration
  preferences: WorkspacePreferences

  createProject: (input: Omit<Project, 'id' | 'createdAt' | 'isMock'>) => Project
  updateProject: (id: number, updates: Omit<Project, 'id' | 'createdAt' | 'isMock'>) => void
  deleteProject: (id: number) => void
  clearProjects: () => void

  addEndpoint: (input: Omit<Endpoint, 'id' | 'isMock'>) => Endpoint
  deleteEndpoint: (id: number) => void

  addIdentity: (input: Omit<TestIdentity, 'id' | 'isMock'>) => TestIdentity
  updateIdentity: (id: number, updates: Omit<TestIdentity, 'id' | 'isMock'>) => void
  deleteIdentity: (id: number) => void

  updateTestConfig: (next: TestConfiguration) => void
  updatePreferences: (patch: Partial<WorkspacePreferences>) => void
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined)

export const useWorkspace = () => {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider')
  return ctx
}

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [projects, setProjects] = useState<Project[]>(() =>
    workspaceMockAdapter.getInitialProjects()
  )
  const [endpoints, setEndpoints] = useState<Endpoint[]>(() =>
    workspaceMockAdapter.getInitialEndpoints()
  )
  const [roles] = useState<RoleDefinition[]>(() =>
    workspaceMockAdapter.getInitialRoles()
  )
  const [identities, setIdentities] = useState<TestIdentity[]>(() =>
    workspaceMockAdapter.getInitialIdentities()
  )
  const [testConfig, setTestConfig] = useState<TestConfiguration>(() =>
    workspaceMockAdapter.getInitialTestConfiguration()
  )
  const [preferences, setPreferences] = useState<WorkspacePreferences>(readPreferences)

  const createProject = useCallback(
    (input: Omit<Project, 'id' | 'createdAt' | 'isMock'>): Project => {
      const created: Project = {
        ...input,
        id: Date.now(),
        createdAt: new Date().toISOString(),
        isMock: true,
      }
      setProjects((prev) => [...prev, created])
      return created
    },
    []
  )

  const updateProject = useCallback(
    (id: number, updates: Omit<Project, 'id' | 'createdAt' | 'isMock'>) => {
      setProjects((prev) =>
        prev.map((project) => (project.id === id ? { ...project, ...updates } : project))
      )
    },
    []
  )

  const deleteProject = useCallback((id: number) => {
    setProjects((prev) => prev.filter((project) => project.id !== id))
    setTestConfig((prev) =>
      prev.projectId === id ? { ...prev, projectId: null } : prev
    )
  }, [])

  const clearProjects = useCallback(() => {
    setProjects([])
    setTestConfig((prev) => ({ ...prev, projectId: null }))
  }, [])

  const addEndpoint = useCallback((input: Omit<Endpoint, 'id' | 'isMock'>): Endpoint => {
    const created: Endpoint = {
      ...input,
      id: Date.now(),
      isMock: true,
    }
    setEndpoints((prev) => [...prev, created])
    return created
  }, [])

  const deleteEndpoint = useCallback((id: number) => {
    setEndpoints((prev) => prev.filter((endpoint) => endpoint.id !== id))
  }, [])

  const addIdentity = useCallback(
    (input: Omit<TestIdentity, 'id' | 'isMock'>): TestIdentity => {
      const created: TestIdentity = {
        ...input,
        id: Date.now(),
        isMock: true,
      }
      setIdentities((prev) => [...prev, created])
      return created
    },
    []
  )

  const updateIdentity = useCallback(
    (id: number, updates: Omit<TestIdentity, 'id' | 'isMock'>) => {
      setIdentities((prev) =>
        prev.map((identity) =>
          identity.id === id ? { ...identity, ...updates } : identity
        )
      )
    },
    []
  )

  const deleteIdentity = useCallback((id: number) => {
    setIdentities((prev) => prev.filter((identity) => identity.id !== id))
    setTestConfig((prev) => ({
      ...prev,
      selectedIdentityIds: prev.selectedIdentityIds.filter((item) => item !== id),
    }))
  }, [])

  const updateTestConfig = useCallback((next: TestConfiguration) => {
    setTestConfig({
      ...next,
      updatedAt: new Date().toISOString(),
    })
  }, [])

  const updatePreferences = useCallback((patch: Partial<WorkspacePreferences>) => {
    setPreferences((prev) => {
      const next = { ...prev, ...patch }
      try {
        window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage errors
      }
      return next
    })
  }, [])

  return (
    <WorkspaceContext.Provider
      value={{
        projects,
        endpoints,
        roles,
        identities,
        testConfig,
        preferences,
        createProject,
        updateProject,
        deleteProject,
        clearProjects,
        addEndpoint,
        deleteEndpoint,
        addIdentity,
        updateIdentity,
        deleteIdentity,
        updateTestConfig,
        updatePreferences,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  )
}
