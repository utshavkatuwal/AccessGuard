import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import { ApiError } from '@/config/api'
import { useAuth } from '@/contexts/AuthContext'
import * as endpointsService from '@/services/endpointsService'
import * as identitiesService from '@/services/identitiesService'
import * as projectsService from '@/services/projectsService'
import * as rolesService from '@/services/rolesService'
import * as targetsService from '@/services/targetsService'
import { createEmptyWorkspace } from '@/services/workspaceService'
import type {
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
    if (!raw) return { compactTables: false, endpointsProjectId: null }
    const parsed = JSON.parse(raw) as Partial<WorkspacePreferences>
    return {
      compactTables: Boolean(parsed.compactTables),
      endpointsProjectId: parsed.endpointsProjectId ?? null,
    }
  } catch {
    return { compactTables: false, endpointsProjectId: null }
  }
}

/** Distinct data states: never silently fall back to local records. */
export type WorkspaceStatus = 'loading' | 'ready' | 'error'
// A rejected session is not a load failure — it ends the session and the
// route guard redirects to sign-in — so there is no 'unauthorized' kind.
export type WorkspaceErrorKind = 'network' | 'server'

export interface WorkspaceError {
  kind: WorkspaceErrorKind
  message: string
}

interface WorkspaceContextValue {
  status: WorkspaceStatus
  error: WorkspaceError | null
  reload: () => void

  projects: Project[]
  /** Real server-side count of discovered endpoints across owned projects. */
  endpointCount: number
  roles: RoleDefinition[]
  identities: TestIdentity[]
  testConfig: TestConfiguration
  preferences: WorkspacePreferences

  /** Runs a request, ending the session on a genuine 401. Pages use this
   *  for their own fetches so every call handles expiry identically. */
  guard: <T>(run: () => Promise<T>) => Promise<T>
  /** Re-reads the server-side endpoint count (after import/delete). */
  refreshEndpointCount: () => Promise<void>

  createProject: (input: Omit<Project, 'id' | 'createdAt'>) => Promise<Project>
  updateProject: (
    id: string,
    updates: Omit<Project, 'id' | 'createdAt'>
  ) => Promise<void>
  deleteProject: (id: string) => Promise<void>
  clearProjects: () => Promise<void>

  addIdentity: (
    projectId: string,
    input: Omit<TestIdentity, 'id' | 'projectId'>
  ) => Promise<TestIdentity>
  updateIdentity: (
    id: string,
    updates: Partial<Omit<TestIdentity, 'id' | 'projectId'>>
  ) => Promise<void>
  deleteIdentity: (id: string) => Promise<void>

  saveTargetConfig: (
    projectId: string,
    input: targetsService.TargetInput
  ) => Promise<void>

  updateTestConfig: (next: TestConfiguration) => void
  updatePreferences: (patch: Partial<WorkspacePreferences>) => void
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined)

export const useWorkspace = () => {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider')
  return ctx
}

const toWorkspaceError = (error: unknown): WorkspaceError => {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return { kind: 'network', message: error.message }
    return { kind: 'server', message: error.message }
  }
  return {
    kind: 'server',
    message:
      error instanceof Error
        ? error.message
        : 'Something went wrong while loading the workspace.',
  }
}

/** True when the backend rejected the session outright (401). */
const isRejectedSession = (error: unknown): boolean =>
  error instanceof ApiError && error.isSessionExpired

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { status: authStatus, user, endSession } = useAuth()
  const initialWorkspace = React.useMemo(() => createEmptyWorkspace(), [])

  const [status, setStatus] = useState<WorkspaceStatus>('loading')
  const [error, setError] = useState<WorkspaceError | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [endpointCount, setEndpointCount] = useState(0)
  const [identities, setIdentities] = useState<TestIdentity[]>([])
  const [roles, setRoles] = useState<RoleDefinition[]>([])
  const [testConfig, setTestConfig] = useState<TestConfiguration>(
    initialWorkspace.testConfiguration
  )
  const [preferences, setPreferences] = useState<WorkspacePreferences>(readPreferences)
  const [reloadToken, setReloadToken] = useState(0)
  // Which account's data is currently held in the states above. Exposure is
  // derived from this, so signing out (or switching accounts) hides everything
  // immediately without any effect-driven state surgery.
  const [loadedBy, setLoadedBy] = useState<string | null>(null)
  const loadId = useRef(0)

  const sessionKey =
    authStatus === 'authenticated' && user ? user.id : null
  const dataVisible = loadedBy !== null && sessionKey === loadedBy

  // Load the workspace snapshot from the backend once the session is known.
  useEffect(() => {
    if (sessionKey === null) return

    const currentId = ++loadId.current
    const ownerId = sessionKey

    Promise.all([
      projectsService.list(),
      rolesService.list(),
      identitiesService.list(),
      // The endpoint count is real server data — the dashboard never shows
      // a fabricated or session-local number.
      endpointsService.summary(),
    ])
      .then(([loadedProjects, loadedRoles, loadedIdentities, endpointSummary]) => {
        if (currentId !== loadId.current) return
        setProjects(loadedProjects)
        setRoles(loadedRoles)
        setIdentities(loadedIdentities)
        setEndpointCount(endpointSummary.total)
        setLoadedBy(ownerId)
        setStatus('ready')
        setError(null)
      })
      .catch((err: unknown) => {
        if (currentId !== loadId.current) return
        // The server no longer recognises this session. Clearing local auth
        // state sends the user back to sign-in — a genuinely expired or
        // revoked session redirects, it does not render an error plate.
        if (isRejectedSession(err)) {
          endSession()
          return
        }
        setLoadedBy(ownerId)
        setError(toWorkspaceError(err))
        setStatus('error')
      })
  }, [sessionKey, reloadToken, endSession])

  const reload = useCallback(() => {
    setError(null)
    setStatus('loading')
    setReloadToken((token) => token + 1)
  }, [])

  // A rejected session during a mutation ends the session exactly like a
  // rejected load does; every other failure keeps propagating unchanged so the
  // calling page shows its own accurate message (validation vs connectivity).
  const guard = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run()
      } catch (err) {
        if (isRejectedSession(err)) endSession()
        throw err
      }
    },
    [endSession]
  )

  // ── Projects ────────────────────────────────────────────────────────────

  const refreshEndpointCount = useCallback(async () => {
    // guard ends the session on a genuine 401; any other failure keeps the
    // last known count rather than blanking the dashboard.
    const next = await guard(() => endpointsService.summary())
    setEndpointCount(next.total)
  }, [guard])

  const createProject = useCallback(
    async (input: Omit<Project, 'id' | 'createdAt'>): Promise<Project> => {
      const created = await guard(() => projectsService.create(input))
      setProjects((prev) => [created, ...prev])
      return created
    },
    [guard]
  )

  const updateProject = useCallback(
    async (id: string, updates: Omit<Project, 'id' | 'createdAt'>) => {
      const updated = await guard(() => projectsService.update(id, updates))
      setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)))
    },
    [guard]
  )

  const deleteProject = useCallback(async (id: string) => {
    await guard(() => projectsService.remove(id))
    setProjects((prev) => prev.filter((project) => project.id !== id))
    setIdentities((prev) => prev.filter((identity) => identity.projectId !== id))
    setRoles((prev) => prev.filter((role) => role.projectId !== id))
    setTestConfig((prev) =>
      prev.projectId === id ? { ...prev, projectId: null } : prev
    )
    // The project's endpoints went with it — recount from the server.
    refreshEndpointCount().catch(() => undefined)
  }, [guard, refreshEndpointCount])

  const clearProjects = useCallback(async () => {
    // Sequential deletes: the spec's bulk action maps to per-project DELETE.
    const ids = projects.map((project) => project.id)
    for (const id of ids) {
      await guard(() => projectsService.remove(id))
    }
    setProjects([])
    setIdentities([])
    setRoles((prev) => prev.filter((role) => !ids.includes(role.projectId)))
    setTestConfig((prev) => ({ ...prev, projectId: null }))
    // Every project (and therefore every endpoint) is gone.
    setEndpointCount(0)
  }, [projects, guard])

  // ── Test identities ─────────────────────────────────────────────────────

  const addIdentity = useCallback(
    async (
      projectId: string,
      input: Omit<TestIdentity, 'id' | 'projectId'>
    ): Promise<TestIdentity> => {
      const created = await guard(() =>
        identitiesService.create(projectId, input)
      )
      setIdentities((prev) => [...prev, created])
      return created
    },
    [guard]
  )

  const updateIdentity = useCallback(
    async (id: string, updates: Partial<Omit<TestIdentity, 'id' | 'projectId'>>) => {
      const updated = await guard(() => identitiesService.update(id, updates))
      setIdentities((prev) =>
        prev.map((identity) => (identity.id === id ? updated : identity))
      )
    },
    [guard]
  )

  const deleteIdentity = useCallback(async (id: string) => {
    await guard(() => identitiesService.remove(id))
    setIdentities((prev) => prev.filter((identity) => identity.id !== id))
    setTestConfig((prev) => ({
      ...prev,
      selectedIdentityIds: prev.selectedIdentityIds.filter((item) => item !== id),
    }))
  }, [guard])

  // ── Target configuration (Test Configuration page) ──────────────────────

  const saveTargetConfig = useCallback(
    async (projectId: string, input: targetsService.TargetInput) => {
      await guard(() => targetsService.upsert(projectId, input))
      setProjects((prev) =>
        prev.map((project) =>
          project.id === projectId
            ? { ...project, targetUrl: input.baseUrl }
            : project
        )
      )
    },
    [guard]
  )

  // ── Local UI state ──────────────────────────────────────────────────────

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
        // Derived exposure: only the signed-in account's snapshot is visible.
        status: dataVisible ? status : 'loading',
        error: dataVisible ? error : null,
        reload,
        projects: dataVisible ? projects : [],
        endpointCount: dataVisible ? endpointCount : 0,
        roles: dataVisible ? roles : [],
        identities: dataVisible ? identities : [],
        testConfig,
        preferences,
        guard,
        refreshEndpointCount,
        createProject,
        updateProject,
        deleteProject,
        clearProjects,
        addIdentity,
        updateIdentity,
        deleteIdentity,
        saveTargetConfig,
        updateTestConfig,
        updatePreferences,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  )
}
