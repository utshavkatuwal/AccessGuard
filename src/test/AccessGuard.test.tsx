import { MemoryRouter } from 'react-router-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { AuthProvider } from '@/contexts/AuthContext'
import { WorkspaceProvider } from '@/contexts/WorkspaceContext'
import { ToastProvider } from '@/components/feedback/Toast'
import { AppRoutes } from '@/App'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import Dashboard from '@/pages/Dashboard'
import Projects from '@/pages/Projects'
import Endpoints from '@/pages/Endpoints'
import UsersRoles from '@/pages/UsersRoles'
import TestRuns from '@/pages/TestRuns'
import Findings from '@/pages/Findings'
import Reports from '@/pages/Reports'
import { ApiError } from '@/config/api'
import type {
  AnalyticsSummary,
  CorrelationCandidate,
  EndpointDetail,
  EndpointSummary,
  Finding,
  FindingHistoryEvent,
  ImportSummary,
  Project,
  RetestRecord,
  RoleDefinition,
  RunComparison,
  SecurityReport,
  SecurityReportDetail,
  SpecPreview,
  TestIdentity,
  TestRun,
  User,
} from '@/types'

// The service layer is the single seam to the backend: tests exercise the real
// contexts and pages against mocked services — never against fabricated page
// fixtures, and never against a live network.
vi.mock('@/services/authService', () => ({
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
}))
vi.mock('@/services/projectsService', () => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('@/services/rolesService', () => ({ list: vi.fn() }))
vi.mock('@/services/identitiesService', () => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('@/services/targetsService', () => ({
  listForProject: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('@/services/endpointsService', () => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  summary: vi.fn(),
}))
vi.mock('@/services/specificationsService', () => ({
  validate: vi.fn(),
  importText: vi.fn(),
  importFile: vi.fn(),
  list: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('@/services/bacService', () => ({
  isActiveRun: vi.fn((status: string) =>
    ['pending', 'validating', 'running'].includes(status)
  ),
  listRuns: vi.fn(),
  getRun: vi.fn(),
  cancelRun: vi.fn(),
  createRun: vi.fn(),
  listFindings: vi.fn(),
  getFinding: vi.fn(),
  updateFindingStatus: vi.fn(),
  getCredential: vi.fn(),
  setCredential: vi.fn(),
  removeCredential: vi.fn(),
  // Phase 5: reporting, workflow, correlation, retest, analytics.
  listFindingHistory: vi.fn(),
  assignFinding: vi.fn(),
  addFindingNote: vi.fn(),
  overrideFindingSeverity: vi.fn(),
  setBusinessImpact: vi.fn(),
  correlationCandidates: vi.fn(),
  decideCorrelation: vi.fn(),
  requestRetest: vi.fn(),
  listRetests: vi.fn(),
  analyticsSummary: vi.fn(),
  runComparison: vi.fn(),
  listReports: vi.fn(),
  createReport: vi.fn(),
  getReport: vi.fn(),
  regenerateReport: vi.fn(),
  downloadReport: vi.fn(),
}))

import * as authService from '@/services/authService'
import * as bacService from '@/services/bacService'
import * as endpointsService from '@/services/endpointsService'
import * as identitiesService from '@/services/identitiesService'
import * as projectsService from '@/services/projectsService'
import * as rolesService from '@/services/rolesService'
import * as specificationsService from '@/services/specificationsService'
import * as targetsService from '@/services/targetsService'

const mockAuth = vi.mocked(authService)
const mockBac = vi.mocked(bacService)
const mockEndpoints = vi.mocked(endpointsService)
const mockProjects = vi.mocked(projectsService)
const mockRoles = vi.mocked(rolesService)
const mockIdentities = vi.mocked(identitiesService)
const mockSpecs = vi.mocked(specificationsService)
const mockTargets = vi.mocked(targetsService)

const TEST_USER: User = {
  id: 'u-1',
  username: 'alice',
  email: 'alice@example.com',
}

const TEST_PROJECT: Project = {
  id: 'p-1',
  name: 'Payments Gateway API',
  description: 'Authorized billing API',
  targetUrl: 'https://demo.invalid',
  environment: 'Sandbox',
  scopeSummary: '/api/*',
  createdAt: '2026-12-19T10:00:00.000Z',
}

const TEST_ROLE: RoleDefinition = {
  id: 'r-1',
  projectId: 'p-1',
  name: 'Standard Member',
  privilegeLevel: 'Standard',
  description: 'Regular user',
  permissionsSummary: 'Read and write own resources',
}

const TEST_IDENTITY: TestIdentity = {
  id: 'i-1',
  projectId: 'p-1',
  name: 'Peer reader',
  email: 'peer@example.invalid',
  roleId: 'r-1',
  authHeaderType: 'Bearer JWT',
  subjectIdentifier: 'usr_peer_1',
  notes: '',
}

function wrap(ui: React.ReactNode, initialEntries: string[] = ['/']) {
  return render(
    <ThemeProvider>
      <AuthProvider>
        <WorkspaceProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
          </ToastProvider>
        </WorkspaceProvider>
      </AuthProvider>
    </ThemeProvider>
  )
}

function renderApp(initialEntries: string[] = ['/']) {
  return wrap(<AppRoutes />, initialEntries)
}

/** Renders a single page inside the authenticated provider stack. */
function renderPage(ui: React.ReactNode) {
  return wrap(ui)
}

/** Signed-in defaults: /auth/me restores a session, workspace loads empty. */
function signInAs(user: User | null = TEST_USER) {
  mockAuth.me.mockResolvedValue(user)
  mockAuth.logout.mockResolvedValue(undefined)
  mockProjects.list.mockResolvedValue([])
  mockRoles.list.mockResolvedValue([])
  mockIdentities.list.mockResolvedValue([])
  mockBac.listRuns.mockResolvedValue({ items: [], total: 0 })
  mockBac.listFindings.mockResolvedValue({ items: [], total: 0 })
  mockBac.listReports.mockResolvedValue({ items: [], total: 0 })
  mockBac.correlationCandidates.mockResolvedValue([])
  mockBac.listFindingHistory.mockResolvedValue([])
  mockBac.listRetests.mockResolvedValue([])
  mockBac.analyticsSummary.mockResolvedValue({
    hasAssessments: false,
    totalRuns: 0,
    totalFindings: 0,
    bySeverity: {},
    byType: {},
    byStatus: {},
    openCount: 0,
    resolvedCount: 0,
    awaitingRemediation: 0,
    recentRuns: [],
    retest: {
      total: 0,
      fixed: 0,
      stillPresent: 0,
      inconclusive: 0,
      regressed: 0,
      successRate: null,
    },
    lastAssessmentAt: null,
  })
  mockBac.getCredential.mockResolvedValue({
    identityId: '',
    authType: 'bearer',
    configured: false,
    displayHint: '',
    updatedAt: null,
  })
  mockEndpoints.summary.mockResolvedValue({
    total: 0,
    byMethod: {},
    byCategory: {},
  })
}

describe('backend not configured', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', '')
    vi.clearAllMocks()
    mockAuth.me.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('redirects unauthenticated users to /login and protects app routes', async () => {
    renderApp(['/projects'])
    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
  })

  it('disables sign-in while no backend is connected and offers no demo credentials', async () => {
    renderApp(['/login'])

    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/backend is not connected/i)

    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeDisabled()
    expect(screen.getByLabelText(/username or email/i)).toBeDisabled()
    expect(screen.getByLabelText(/^password$/i)).toBeDisabled()

    // No fabricated credentials, demo accounts, or local session fallbacks.
    expect(screen.queryByText(/any password/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/mock/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /remember me/i })).not.toBeInTheDocument()
  })

  it('disables account creation while no backend is connected', async () => {
    renderApp(['/register'])

    expect(
      await screen.findByRole('heading', { name: /create your account/i })
    ).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      /account creation is disabled/i
    )
    expect(screen.getByRole('button', { name: /create account/i })).toBeDisabled()
    expect(screen.queryByText(/mock/i)).not.toBeInTheDocument()
  })
})

describe('session lifecycle (configured backend)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1')
    vi.clearAllMocks()
    signInAs()
    mockTargets.upsert.mockResolvedValue({
      id: 't-1',
      projectId: 'p-1',
      targetName: 'Payments Gateway API target',
      baseUrl: 'https://demo.invalid',
      description: '',
      targetScope: 'Strict Host',
      allowedPaths: '/api/*',
      excludedPaths: '',
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('restores the session from the cookie via /auth/me and renders the app', async () => {
    renderApp(['/dashboard'])

    expect(
      await screen.findByRole('heading', { name: /no scans have been run yet\./i })
    ).toBeInTheDocument()
    expect(mockAuth.me).toHaveBeenCalledTimes(1)
    expect(screen.getByText('API connected')).toBeInTheDocument()
  })

  it('stays on the login page when /auth/me reports no session', async () => {
    mockAuth.me.mockResolvedValue(null)
    renderApp(['/dashboard'])

    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
  })

  it('shows the session-restore plate instead of redirecting while checking', async () => {
    mockAuth.me.mockReturnValue(new Promise<User | null>(() => {})) // never resolves
    renderApp(['/dashboard'])

    expect(await screen.findByRole('status')).toHaveTextContent(
      /restoring session/i
    )
    expect(
      screen.queryByRole('heading', { name: /sign in to accessguard/i })
    ).not.toBeInTheDocument()
  })

  it('signs out through the header and returns to the login page', async () => {
    const user = userEvent.setup()
    renderApp(['/dashboard'])

    await screen.findByRole('heading', { name: /no scans have been run yet\./i })

    await user.click(screen.getByRole('button', { name: /alice/i }))
    await user.click(await screen.findByRole('menuitem', { name: /sign out/i }))

    expect(mockAuth.logout).toHaveBeenCalledTimes(1)
    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
  })
})

// The original bug rendered "Session expired" for failures that were nothing
// of the sort. These pin the classification down: a rejected session ends the
// session and returns the user to sign-in, while every other failure keeps its
// own identity and is never labelled as expiry.
describe('session expiry vs other failures', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1')
    vi.clearAllMocks()
    signInAs()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns to sign-in when the server rejects the session on load (401)', async () => {
    mockProjects.list.mockRejectedValue(
      new ApiError(401, 'session_expired', 'Your session has expired. Please sign in again.')
    )

    renderApp(['/projects'])

    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
    // It redirects rather than parking an expired plate on the page.
    expect(screen.queryByText(/session expired/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('returns to sign-in when a mutation is rejected (401)', async () => {
    const user = userEvent.setup()
    renderApp(['/projects'])
    await screen.findByText(/no projects have been created\./i)

    mockProjects.create.mockRejectedValue(
      new ApiError(401, 'session_expired', 'Your session has expired. Please sign in again.')
    )
    await user.type(screen.getByLabelText(/project name/i), 'Doomed project')
    await user.click(screen.getByRole('button', { name: /^create project$/i }))

    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
    expect(screen.queryByText(/session expired/i)).not.toBeInTheDocument()
  })

  it('shows a server-error plate for a 500 instead of claiming expiry', async () => {
    mockProjects.list.mockRejectedValue(
      new ApiError(500, 'internal_error', 'Something went wrong on our side. Please try again.')
    )

    renderPage(<Projects />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/the request could not be completed/i)
    expect(alert).toHaveTextContent(/something went wrong on our side/i)
    expect(alert).not.toHaveTextContent(/session expired/i)
    expect(alert).not.toHaveTextContent(/cannot reach/i)
    // A retry is offered rather than a forced sign-out.
    expect(
      screen.getByRole('button', { name: /try again/i })
    ).toBeInTheDocument()
  })

  it('shows a validation failure as itself, never as expiry', async () => {
    const user = userEvent.setup()
    renderPage(<Projects />)
    await screen.findByText(/no projects have been created\./i)

    mockProjects.create.mockRejectedValue(
      new ApiError(422, 'validation_error', 'Some fields need attention.')
    )
    await user.type(screen.getByLabelText(/project name/i), 'Bad project')
    await user.click(screen.getByRole('button', { name: /^create project$/i }))

    expect(await screen.findByText('Some fields need attention.')).toBeInTheDocument()
    expect(screen.queryByText(/session expired/i)).not.toBeInTheDocument()
    // Still signed in: a 422 is not a reason to sign the user out.
    expect(screen.getByText(/no projects have been created\./i)).toBeInTheDocument()
  })
})

describe('projects against the API', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1')
    vi.clearAllMocks()
    signInAs()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('starts with no projects and supports create, edit, and delete', async () => {
    const user = userEvent.setup()
    let stored: Project[] = []
    mockProjects.list.mockImplementation(async () => stored)
    mockProjects.create.mockImplementation(async (input) => {
      const created: Project = {
        ...input,
        id: 'p-new',
        createdAt: new Date().toISOString(),
      }
      stored = [created]
      return created
    })
    mockProjects.update.mockImplementation(async (id, updates) => {
      const updated = { ...stored[0], ...updates, id }
      stored = [updated]
      return updated
    })
    mockProjects.remove.mockImplementation(async () => {
      stored = []
    })

    renderPage(<Projects />)

    expect(
      await screen.findByText(/no projects have been created\./i)
    ).toBeInTheDocument()

    await user.type(screen.getByLabelText(/project name/i), 'Payments Gateway API')
    await user.click(screen.getByRole('button', { name: /create project/i }))
    expect(await screen.findByText('Payments Gateway API')).toBeInTheDocument()
    expect(mockProjects.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Payments Gateway API' })
    )

    await user.click(
      screen.getByRole('button', { name: /edit payments gateway api/i })
    )
    const editInput = screen.getAllByLabelText(/project name/i)[0]
    await user.clear(editInput)
    await user.type(editInput, 'Payments Gateway v2')
    await user.click(screen.getByRole('button', { name: /save changes/i }))
    expect(await screen.findByText('Payments Gateway v2')).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: /delete payments gateway v2/i })
    )
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /delete project/i }))

    await waitFor(() => {
      expect(screen.queryByText('Payments Gateway v2')).not.toBeInTheDocument()
    })
    expect(mockProjects.remove).toHaveBeenCalledWith('p-new')
    expect(await screen.findByText(/no projects have been created\./i)).toBeInTheDocument()
  })

  it('shows a connection error plate when the backend is unreachable', async () => {
    mockProjects.list.mockRejectedValue(
      new ApiError(0, 'network_error', 'Cannot reach the AccessGuard backend.')
    )

    renderPage(<Projects />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/cannot reach the accessguard backend/i)
    // Unreachable backend is a connectivity problem, never an expired session.
    expect(alert).not.toHaveTextContent(/session expired/i)
    expect(
      screen.queryByText(/no projects have been created\./i)
    ).not.toBeInTheDocument()

    // Retry re-issues the request and recovers.
    mockProjects.list.mockResolvedValue([])
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByText(/no projects have been created\./i)).toBeInTheDocument()
  })

  it('surfaces a server rejection instead of silently keeping the form', async () => {
    const user = userEvent.setup()
    mockProjects.create.mockRejectedValue(
      new ApiError(409, 'conflict', 'That name is already taken.')
    )

    renderPage(<Projects />)
    await screen.findByText(/no projects have been created\./i)

    await user.type(screen.getByLabelText(/project name/i), 'Duplicate')
    await user.click(screen.getByRole('button', { name: /create project/i }))

    expect(await screen.findByText('That name is already taken.')).toBeInTheDocument()
    expect(screen.getByText(/no projects have been created\./i)).toBeInTheDocument()
  })

  it('shows the loading state while the workspace snapshot is in flight', async () => {
    mockProjects.list.mockReturnValue(new Promise<Project[]>(() => {}))

    renderPage(<Projects />)

    expect(await screen.findByText(/loading projects…/i)).toBeInTheDocument()
    expect(
      screen.queryByText(/no projects have been created\./i)
    ).not.toBeInTheDocument()
  })
})

describe('users & roles against the API', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1')
    vi.clearAllMocks()
    signInAs()
    mockProjects.list.mockResolvedValue([TEST_PROJECT])
    mockRoles.list.mockResolvedValue([TEST_ROLE])
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('asks for a project first when none exist', async () => {
    mockProjects.list.mockResolvedValue([])
    mockRoles.list.mockResolvedValue([])

    renderPage(<UsersRoles />)

    expect(await screen.findByText(/create a project first\./i)).toBeInTheDocument()
  })

  it('adds a test identity to a selected project', async () => {
    const user = userEvent.setup()
    mockIdentities.list.mockResolvedValue([])
    mockIdentities.create.mockResolvedValue(TEST_IDENTITY)

    renderPage(<UsersRoles />)

    expect(
      await screen.findByText(/no test identities configured\./i)
    ).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText(/project/i), 'p-1')
    await user.type(screen.getByLabelText(/identity name/i), 'Peer reader')
    await user.type(screen.getByLabelText(/email identifier/i), 'peer@example.invalid')
    await user.selectOptions(screen.getByLabelText(/assigned role/i), 'r-1')
    await user.type(screen.getByLabelText(/subject identifier/i), 'usr_peer_1')
    await user.click(screen.getByRole('button', { name: /add test identity/i }))

    expect(await screen.findByText('Peer reader')).toBeInTheDocument()
    expect(mockIdentities.create).toHaveBeenCalledWith(
      'p-1',
      expect.objectContaining({ name: 'Peer reader', roleId: 'r-1' })
    )
    expect(screen.queryByText(/no test identities configured\./i)).not.toBeInTheDocument()
  })

  it('renders seeded role definitions from the API', async () => {
    mockIdentities.list.mockResolvedValue([])

    renderPage(<UsersRoles />)

    expect(await screen.findByText('Standard Member')).toBeInTheDocument()
    expect(screen.getByText('Standard Privilege')).toBeInTheDocument()
  })
})

describe('workspace views and local state', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1')
    vi.clearAllMocks()
    signInAs()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('shows an empty dashboard with no fabricated metrics or mock labels', async () => {
    renderPage(<Dashboard />)

    expect(await screen.findByText(/no scans have been run yet\./i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Workspace Inventory' })).toBeInTheDocument()
    expect(screen.getByText('API connected')).toBeInTheDocument()

    // Inventory counts are real (all zero) rather than invented.
    expect(screen.getAllByText('0')).toHaveLength(3)
    expect(screen.queryByText(/mock/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/dev data/i)).not.toBeInTheDocument()
  })

  it('renders empty states for test runs, findings, and reports', async () => {
    renderPage(<TestRuns />)
    expect(await screen.findByText(/no test runs yet/i)).toBeInTheDocument()

    renderPage(<Findings />)
    expect(await screen.findByText(/no confirmed findings/i)).toBeInTheDocument()

    renderPage(<Reports />)
    expect(await screen.findByText(/no projects yet\./i)).toBeInTheDocument()
  })

  it('switches and persists the theme from the public chrome', async () => {
    const user = userEvent.setup()
    renderPage(<ThemeToggle />)

    const toggle = screen.getByRole('button', { name: /switch theme/i })
    await user.click(toggle)

    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(window.localStorage.getItem('accessguard-theme-preference')).toBe('light')

    await user.click(toggle)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(window.localStorage.getItem('accessguard-theme-preference')).toBe('dark')
  })
})

// ── Endpoint discovery (Phase 3) ──────────────────────────────────────────
// The inventory is server-paginated and project-scoped: these tests exercise
// the real page against mocked services, never fabricated page fixtures.

const DISCOVERY_PROJECT: Project = {
  id: 'p-disc',
  name: 'Discovery API',
  description: 'Specification-backed inventory',
  targetUrl: null,
  environment: 'Development',
  scopeSummary: '/api/*',
  createdAt: '2026-12-20T09:00:00.000Z',
}

const ENDPOINT_ROW: EndpointSummary = {
  id: 'e-1',
  projectId: 'p-disc',
  specificationId: 's-1',
  method: 'GET',
  path: '/api/v1/users/{user_id}',
  operationId: 'getUser',
  summary: 'Fetch user',
  category: 'user_management',
  tags: ['users'],
  security: { required: ['bearerAuth'], optional: [], inherited: true },
  deprecated: false,
  discoverySource: 'openapi_import',
  updatedAt: '2026-12-20T09:30:00.000Z',
}

const ENDPOINT_DETAIL: EndpointDetail = {
  ...ENDPOINT_ROW,
  description: 'Returns a single user record.',
  parameters: [
    {
      name: 'user_id',
      in: 'path',
      required: true,
      description: 'User identifier',
      schema: { type: 'string' },
    },
  ],
  requestBody: {
    required: true,
    content: { 'application/json': { type: 'object' } },
  },
  responses: {
    '200': {
      description: 'OK',
      content: { 'application/json': { type: 'object' } },
    },
  },
  createdAt: '2026-12-20T09:30:00.000Z',
}

const VALID_PREVIEW: SpecPreview = {
  valid: true,
  title: 'Discovery API',
  documentVersion: '1.0.0',
  specVersion: '3.1.0',
  specFormat: 'openapi',
  pathsCount: 3,
  operationsCount: 4,
  methods: ['GET', 'POST'],
  tags: ['users'],
  securitySchemes: [
    { key: 'bearerAuth', type: 'http', scheme: 'bearer', location: '', parameterName: '' },
  ],
  warnings: [],
  skipped: [],
  errors: [],
  duplicateContentHash: false,
}

const IMPORT_RESULT: ImportSummary = {
  specification: {
    id: 's-1',
    projectId: 'p-disc',
    originalFilename: 'api.json',
    specVersion: '3.1.0',
    specFormat: 'openapi',
    specTitle: 'Discovery API',
    importStatus: 'imported',
    contentHash: 'abc123',
    operationCount: 4,
    endpointCount: 4,
    importedAt: '2026-12-20T10:00:00.000Z',
    createdBy: 'u-1',
  },
  totalOperations: 4,
  new: 3,
  updated: 1,
  unchanged: 0,
  skipped: [{ path: '/broken', method: 'GET', reason: 'Malformed path' }],
  warnings: [],
}

/** Signed in with one project — the discovery page's baseline. */
function signInWithProject() {
  signInAs()
  mockProjects.list.mockResolvedValue([DISCOVERY_PROJECT])
}

describe('endpoint inventory against the API', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1')
    vi.clearAllMocks()
    signInWithProject()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('asks for a project first when none exist', async () => {
    mockProjects.list.mockResolvedValue([])
    renderPage(<Endpoints />)

    expect(
      await screen.findByText(/no projects have been created yet\./i)
    ).toBeInTheDocument()
    expect(mockEndpoints.list).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: /import specification/i })
    ).toBeDisabled()
  })

  it('renders the server page with real counts and no mock rows', async () => {
    mockEndpoints.list.mockResolvedValue({ items: [ENDPOINT_ROW], total: 42 })
    renderPage(<Endpoints />)

    expect(await screen.findByText('/api/v1/users/{user_id}')).toBeInTheDocument()
    expect(screen.getByText('Showing 1–25 of 42 endpoints')).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.getByText('Required · bearerAuth')).toBeInTheDocument()
    expect(screen.getByText('Imported')).toBeInTheDocument()
    expect(screen.queryByText(/mock/i)).not.toBeInTheDocument()

    // One request, project-scoped, server-paginated.
    expect(mockEndpoints.list).toHaveBeenCalledTimes(1)
    const [projectId, params] = mockEndpoints.list.mock.calls[0]
    expect(projectId).toBe('p-disc')
    expect(params).toMatchObject({ page: 1, pageSize: 25, sort: 'path', order: 'asc' })
  })

  it('shows the empty state and a working manual add', async () => {
    mockEndpoints.list.mockResolvedValue({ items: [], total: 0 })
    mockEndpoints.create.mockResolvedValue({
      ...ENDPOINT_DETAIL,
      discoverySource: 'manual',
      specificationId: null,
      method: 'GET',
      path: '/manual/thing',
    })
    const user = userEvent.setup()
    renderPage(<Endpoints />)

    expect(
      await screen.findByText(/no endpoints in this project yet\./i)
    ).toBeInTheDocument()

    await user.type(screen.getByLabelText(/endpoint path/i), '/manual/thing')
    await user.click(screen.getByRole('button', { name: /^add endpoint$/i }))

    expect(await screen.findByText(/added endpoint GET/i)).toBeInTheDocument()
    expect(mockEndpoints.create).toHaveBeenCalledWith(
      'p-disc',
      expect.objectContaining({ method: 'GET', path: '/manual/thing' })
    )
  })

  it('surfaces a duplicate manual endpoint as a conflict, not success', async () => {
    mockEndpoints.list.mockResolvedValue({ items: [], total: 0 })
    mockEndpoints.create.mockRejectedValue(
      new ApiError(409, 'endpoint_exists', 'An endpoint with this method and path already exists in this project.')
    )
    const user = userEvent.setup()
    renderPage(<Endpoints />)

    await screen.findByText(/no endpoints in this project yet\./i)
    await user.type(screen.getByLabelText(/endpoint path/i), '/dup')
    await user.click(screen.getByRole('button', { name: /^add endpoint$/i }))

    expect(await screen.findByText(/already exists in this project/i)).toBeInTheDocument()
    expect(screen.queryByText(/added endpoint/i)).not.toBeInTheDocument()
  })

  it('passes search and filters to the server and shows a filter empty state', async () => {
    mockEndpoints.list.mockResolvedValue({ items: [], total: 0 })
    const user = userEvent.setup()
    renderPage(<Endpoints />)

    await screen.findByText(/no endpoints in this project yet\./i)
    await user.type(screen.getByLabelText(/search endpoints/i), 'orders')
    await user.selectOptions(screen.getByLabelText(/filter by http method/i), 'POST')

    await waitFor(() => {
      const last = mockEndpoints.list.mock.calls.at(-1)?.[1]
      expect(last).toMatchObject({ q: 'orders', method: 'POST' })
    })
    expect(await screen.findByText(/no endpoints match these filters/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /clear filters/i }))
    await waitFor(() => {
      const last = mockEndpoints.list.mock.calls.at(-1)?.[1]
      expect(last).toMatchObject({ q: undefined, method: undefined })
    })
  })

  it('opens the detail drawer with parameters, body, responses, and security', async () => {
    mockEndpoints.list.mockResolvedValue({ items: [ENDPOINT_ROW], total: 1 })
    mockEndpoints.get.mockResolvedValue(ENDPOINT_DETAIL)
    const user = userEvent.setup()
    renderPage(<Endpoints />)

    await user.click(await screen.findByText('/api/v1/users/{user_id}'))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    // Full detail is fetched separately from the list row.
    await waitFor(() => expect(mockEndpoints.get).toHaveBeenCalledWith('e-1'))
    expect(await screen.findByText('user_id')).toBeInTheDocument()
    expect(screen.getByText(/required body/i)).toBeInTheDocument()
    expect(screen.getByText('200')).toBeInTheDocument()
    expect(screen.getByText('bearerAuth')).toBeInTheDocument()
    expect(screen.getByText(/no requests were sent/i)).toBeInTheDocument()
  })

  it('shows a server error plate when the list request fails', async () => {
    mockEndpoints.list.mockRejectedValue(
      new ApiError(500, 'internal_error', 'Something went wrong on the server.')
    )
    renderPage(<Endpoints />)

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText(/something went wrong on the server/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('validates, previews, confirms, and reports an import', async () => {
    mockEndpoints.list.mockResolvedValue({ items: [], total: 0 })
    mockSpecs.validate.mockResolvedValue(VALID_PREVIEW)
    mockSpecs.importText.mockResolvedValue(IMPORT_RESULT)
    const user = userEvent.setup()
    renderPage(<Endpoints />)

    await user.click(await screen.findByRole('button', { name: /import specification/i }))
    const dialog = await screen.findByRole('dialog')

    // Paste flow: validate without persisting anything.
    await user.click(within(dialog).getByRole('tab', { name: /paste text/i }))
    await user.click(within(dialog).getByLabelText(/specification document/i))
    await user.paste('{"openapi":"3.1.0"}')
    await user.click(within(dialog).getByRole('button', { name: /validate specification/i }))

    // Preview: metadata only, nothing written yet.
    expect(await within(dialog).findByText('Discovery API')).toBeInTheDocument()
    expect(within(dialog).getByText('openapi 3.1.0')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        (_content, element) =>
          element?.tagName === 'LI' &&
          (element.textContent ?? '').includes('bearerAuth — http (bearer)')
      )
    ).toBeInTheDocument()
    expect(mockSpecs.importText).not.toHaveBeenCalled()
    expect(mockEndpoints.list).toHaveBeenCalledTimes(1) // still the initial load

    // Confirm → transactional import → exact counts.
    await user.click(within(dialog).getByRole('button', { name: /import 4 operations/i }))
    expect(await within(dialog).findByText('Import summary')).toBeInTheDocument()
    expect(within(dialog).getByText('3')).toBeInTheDocument() // new
    expect(within(dialog).getByText('1')).toBeInTheDocument() // updated
    expect(
      within(dialog).getByText(
        (_content, element) =>
          element?.tagName === 'SPAN' &&
          (element.textContent ?? '').includes('/broken')
      )
    ).toBeInTheDocument() // skipped shown
    expect(mockSpecs.importText).toHaveBeenCalledWith(
      'p-disc',
      '{"openapi":"3.1.0"}',
      undefined
    )
    // The inventory refetches after a confirmed import.
    await waitFor(() => expect(mockEndpoints.list.mock.calls.length).toBeGreaterThan(1))
  })

  it('reports validation errors without ever reaching import', async () => {
    mockEndpoints.list.mockResolvedValue({ items: [], total: 0 })
    mockSpecs.validate.mockResolvedValue({
      ...VALID_PREVIEW,
      valid: false,
      errors: ['Unsupported OpenAPI version 4.0.0.'],
    })
    const user = userEvent.setup()
    renderPage(<Endpoints />)

    await user.click(await screen.findByRole('button', { name: /import specification/i }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('tab', { name: /paste text/i }))
    await user.click(within(dialog).getByLabelText(/specification document/i))
    await user.paste('{bad')
    await user.click(within(dialog).getByRole('button', { name: /validate specification/i }))

    expect(await within(dialog).findByText(/cannot be imported/i)).toBeInTheDocument()
    expect(within(dialog).getByText(/unsupported openapi version/i)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /import \d+ operations/i })).toBeNull()
    expect(mockSpecs.importText).not.toHaveBeenCalled()
  })

  it('shows a real endpoint count on the dashboard after import', async () => {
    mockEndpoints.summary.mockResolvedValue({
      total: 12,
      byMethod: { GET: 8, POST: 4 },
      byCategory: { resource_management: 12 },
    })
    renderPage(<Dashboard />)

    expect(await screen.findByText(/no scans have been run yet\./i)).toBeInTheDocument()
    expect(await screen.findByText('12')).toBeInTheDocument()
  })
})

// ── Reporting & remediation workflow (Phase 5) ─────────────────────────────
// Reports render from an immutable snapshot of persisted records; findings
// carry an audited lifecycle; comparisons and analytics are computed from
// real rows. Every mock below mirrors the API contract exactly.

const P5_RUN: TestRun = {
  id: 'run-baseline',
  projectId: 'p-1',
  name: 'Baseline assessment',
  status: 'completed',
  policyMode: 'paired',
  configSnapshot: {
    targetBaseUrl: 'https://demo.invalid',
    modificationTesting: false,
  },
  casesTotal: 8,
  casesCompleted: 8,
  counts: {
    allowed: 4,
    denied: 4,
    confirmed: 2,
    potential: 1,
    inconclusive: 0,
    errors: 0,
    total: 8,
  },
  cancelRequested: false,
  error: '',
  startedAt: '2026-12-23T10:00:00.000Z',
  finishedAt: '2026-12-23T10:12:00.000Z',
  createdAt: '2026-12-23T10:00:00.000Z',
  updatedAt: '2026-12-23T10:12:00.000Z',
}

const P5_RUN_B: TestRun = {
  ...P5_RUN,
  id: 'run-followup',
  name: 'Follow-up assessment',
  startedAt: '2026-12-24T09:00:00.000Z',
  finishedAt: '2026-12-24T09:14:00.000Z',
  createdAt: '2026-12-24T09:00:00.000Z',
  updatedAt: '2026-12-24T09:14:00.000Z',
}

const P5_FINDING: Finding = {
  id: 'f-1',
  projectId: 'p-1',
  runId: 'run-baseline',
  caseId: 'case-1',
  method: 'GET',
  path: '/api/invoices/{id}',
  findingType: 'bola_idor',
  title: 'Cross-tenant invoice read',
  description: 'A peer identity read another tenant’s invoice record.',
  resourceClass: 'invoice',
  resourceIdentifier: 'inv_…0042',
  expectedBehavior: 'Expected: deny',
  observedBehavior: 'Observed 200 with the peer token',
  evidence: { comparison: { probe_status: 200 } },
  confidence: 'confirmed',
  severity: 'high',
  status: 'in_remediation',
  remediation: 'Enforce object-level authorization on invoice lookups.',
  firstDetectedAt: '2026-12-23T10:05:00.000Z',
  lastObservedAt: '2026-12-23T10:05:00.000Z',
  assignedTo: 'u-1',
  businessImpact: 'Customer invoices readable cross-tenant.',
  severityOriginal: 'high',
  severityOverride: 'critical',
  severityOverrideJustification: 'Invoices carry payment references.',
  severityOverriddenAt: '2026-12-23T11:00:00.000Z',
  duplicateOf: null,
}

const P5_FINDING_B: Finding = {
  ...P5_FINDING,
  id: 'f-2',
  title: 'Cross-tenant invoice line read',
  path: '/api/invoices/{id}/lines',
  severityOverride: null,
  severityOverrideJustification: '',
  severityOverriddenAt: null,
  assignedTo: null,
  businessImpact: '',
}

const P5_REPORT: SecurityReport = {
  id: 'rep-1',
  projectId: 'p-1',
  reportType: 'full_assessment',
  title: 'Baseline authorization report',
  status: 'generated',
  version: 1,
  parentReportId: null,
  runIds: ['run-baseline'],
  formats: ['pdf', 'html', 'json'],
  artifactSizes: { pdf: 48210, html: 12300, json: 9800 },
  snapshotBytes: 22100,
  error: '',
  generatedAt: '2026-12-23T12:00:00.000Z',
  createdBy: 'u-1',
  createdAt: '2026-12-23T12:00:00.000Z',
  updatedAt: '2026-12-23T12:00:00.000Z',
}

const P5_REPORT_DETAIL: SecurityReportDetail = {
  ...P5_REPORT,
  snapshot: {
    schemaVersion: '1.0',
    summary: { total: 1, bySeverity: { high: 1 } },
    findings: [
      {
        id: 'f-1',
        title: 'Cross-tenant invoice read',
        severity: 'high',
        status: 'in_remediation',
        method: 'GET',
        path: '/api/invoices/{id}',
      },
    ],
    assessments: [
      { id: 'run-baseline', name: 'Baseline assessment', status: 'completed' },
    ],
    limitations: [
      'Coverage reflects only the endpoints selected for each run.',
    ],
  },
}

const P5_HISTORY: FindingHistoryEvent[] = [
  {
    id: 'h-1',
    findingId: 'f-1',
    eventType: 'status_change',
    previousStatus: 'open',
    newStatus: 'in_remediation',
    userId: 'u-1',
    username: 'alice',
    detail: { note: 'sprint 12' },
    createdAt: '2026-12-23T11:00:00.000Z',
  },
]

const P5_RETEST: RetestRecord = {
  id: 'rt-1',
  findingId: 'f-1',
  runId: 'run-retest',
  status: 'completed',
  outcome: 'fixed',
  originalStatus: 'in_remediation',
  comparison: {
    endpointCasesCovered: true,
    reason: 'no violation reobserved with passing controls',
  },
  createdBy: 'u-1',
  finalizedAt: '2026-12-23T13:00:00.000Z',
  createdAt: '2026-12-23T12:30:00.000Z',
  updatedAt: '2026-12-23T13:00:00.000Z',
}

const P5_CORRELATION: CorrelationCandidate = {
  canonicalFinding: P5_FINDING,
  duplicateFinding: P5_FINDING_B,
  matchScore: 0.8,
  comparedAttributes: {
    category: { matched: true },
    endpointMethod: { matched: true },
  },
}

const P5_SUMMARY: AnalyticsSummary = {
  hasAssessments: true,
  totalRuns: 1,
  totalFindings: 2,
  bySeverity: { critical: 1, high: 1 },
  byType: { bola_idor: 2 },
  byStatus: { in_remediation: 1, open: 1 },
  openCount: 2,
  resolvedCount: 0,
  awaitingRemediation: 1,
  recentRuns: [
    {
      id: 'run-baseline',
      name: 'Baseline assessment',
      status: 'completed',
      casesTotal: 8,
      casesCompleted: 8,
      finishedAt: '2026-12-23T10:12:00.000Z',
      createdAt: '2026-12-23T10:00:00.000Z',
    },
  ],
  retest: {
    total: 1,
    fixed: 1,
    stillPresent: 0,
    inconclusive: 0,
    regressed: 0,
    successRate: 100,
  },
  lastAssessmentAt: '2026-12-23T10:12:00.000Z',
}

const P5_COMPARISON: RunComparison = {
  runA: {
    id: 'run-baseline',
    name: 'Baseline assessment',
    status: 'completed',
    finishedAt: '2026-12-23T10:12:00.000Z',
    casesTotal: 8,
    findingsTotal: 1,
    endpointsCovered: 3,
  },
  runB: {
    id: 'run-followup',
    name: 'Follow-up assessment',
    status: 'completed',
    finishedAt: '2026-12-24T09:14:00.000Z',
    casesTotal: 8,
    findingsTotal: 1,
    endpointsCovered: 4,
  },
  newFindings: [P5_FINDING],
  resolvedFindings: [],
  persistentFindings: [],
  reappearingFindings: [],
  severityChanged: [],
  endpointsOnlyInA: [],
  endpointsOnlyInB: ['/api/invoices/{id}/lines'],
  endpointsInBoth: ['/api/invoices/{id}'],
  configDiffers: true,
  configDifferences: ['Endpoint selection differs (3 vs 4 endpoints).'],
  limitations: [
    'The runs selected different endpoints, so differences may reflect coverage rather than fixes.',
  ],
}

describe('reporting and remediation workflow (Phase 5)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000/api/v1')
    vi.clearAllMocks()
    signInAs()
    mockProjects.list.mockResolvedValue([TEST_PROJECT])
    mockBac.listRuns.mockResolvedValue({ items: [P5_RUN, P5_RUN_B], total: 2 })
    mockBac.listReports.mockResolvedValue({ items: [P5_REPORT], total: 1 })
    mockBac.listFindings.mockResolvedValue({ items: [P5_FINDING], total: 1 })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('lists generated reports and downloads via the authenticated endpoint', async () => {
    mockBac.downloadReport.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderPage(<Reports />)

    expect(await screen.findByText('Baseline authorization report')).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', {
        name: /download pdf for baseline authorization report/i,
      })
    )
    expect(mockBac.downloadReport).toHaveBeenCalledWith('rep-1', 'pdf')
    expect(await screen.findByText(/pdf download started/i)).toBeInTheDocument()
  })

  it('generates a report from a selected completed assessment', async () => {
    mockBac.createReport.mockResolvedValue(P5_REPORT)
    const user = userEvent.setup()
    renderPage(<Reports />)

    await user.click(
      await screen.findByLabelText(/select assessment baseline assessment/i)
    )
    await user.click(screen.getByRole('button', { name: /generate report/i }))

    expect(mockBac.createReport).toHaveBeenCalledWith(
      'p-1',
      expect.objectContaining({ reportType: 'full_assessment', runIds: ['run-baseline'] })
    )
    expect(await screen.findByText(/report generated/i)).toBeInTheDocument()
  })

  it('requires exactly one assessment for a test-run report', async () => {
    const user = userEvent.setup()
    renderPage(<Reports />)

    await user.click(
      await screen.findByLabelText(/select assessment baseline assessment/i)
    )
    await user.click(
      screen.getByLabelText(/select assessment follow-up assessment/i)
    )
    await user.selectOptions(
      screen.getByLabelText(/report type/i),
      'test_run'
    )

    expect(await screen.findByText(/exactly one assessment/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /generate report/i })).toBeDisabled()
    expect(mockBac.createReport).not.toHaveBeenCalled()
  })

  it('previews the immutable snapshot a report was rendered from', async () => {
    mockBac.getReport.mockResolvedValue(P5_REPORT_DETAIL)
    const user = userEvent.setup()
    renderPage(<Reports />)

    await user.click(
      await screen.findByRole('button', {
        name: /preview baseline authorization report/i,
      })
    )

    expect(mockBac.getReport).toHaveBeenCalledWith('rep-1')
    expect(await screen.findByText('Severity distribution')).toBeInTheDocument()
    expect(
      screen.getByText(/cross-tenant invoice read/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/coverage reflects only the endpoints/i)
    ).toBeInTheDocument()
    // Documented snapshot metadata, not live data.
    expect(screen.getByText('Schema version')).toBeInTheDocument()
    expect(screen.getByText('1.0')).toBeInTheDocument()
  })

  it('renders findings with effective severity and override provenance', async () => {
    renderPage(<Findings />)

    expect(await screen.findByText('Cross-tenant invoice read')).toBeInTheDocument()
    // Effective severity comes from the override…
    expect(screen.getByText('critical')).toBeInTheDocument()
    expect(screen.getByText('overridden')).toBeInTheDocument()
    expect(screen.getAllByText('In remediation').length).toBeGreaterThan(0)
    expect(screen.getByText(/IDOR \/ BOLA/)).toBeInTheDocument()
  })

  it('applies an audited status transition from the finding drawer', async () => {
    mockBac.updateFindingStatus.mockResolvedValue({
      ...P5_FINDING,
      status: 'resolved',
    })
    const user = userEvent.setup()
    renderPage(<Findings />)

    await user.click(
      await screen.findByRole('button', {
        name: /view details for cross-tenant invoice read/i,
      })
    )
    await user.selectOptions(screen.getByLabelText(/next status/i), 'resolved')
    await user.click(screen.getByRole('button', { name: /^apply$/i }))

    expect(mockBac.updateFindingStatus).toHaveBeenCalledWith(
      'f-1',
      'resolved',
      ''
    )
  })

  it('refuses a severity override without a substantive justification', async () => {
    mockBac.overrideFindingSeverity.mockResolvedValue({
      ...P5_FINDING,
      severityOverride: 'low',
    })
    const user = userEvent.setup()
    renderPage(<Findings />)

    await user.click(
      await screen.findByRole('button', {
        name: /view details for cross-tenant invoice read/i,
      })
    )
    await user.selectOptions(screen.getByLabelText(/override severity/i), 'low')
    await user.type(screen.getByLabelText(/override justification/i), 'short')
    await user.click(
      screen.getByRole('button', { name: /apply override/i })
    )
    expect(mockBac.overrideFindingSeverity).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText(/override justification/i))
    await user.type(
      screen.getByLabelText(/override justification/i),
      'internal tool, low exposure'
    )
    await user.click(screen.getByRole('button', { name: /apply override/i }))
    expect(mockBac.overrideFindingSeverity).toHaveBeenCalledWith(
      'f-1',
      'low',
      'internal tool, low exposure'
    )
  })

  it('shows workflow history and records new notes', async () => {
    mockBac.listFindingHistory.mockResolvedValue(P5_HISTORY)
    mockBac.addFindingNote.mockResolvedValue({
      id: 'h-2',
      findingId: 'f-1',
      eventType: 'note',
      previousStatus: null,
      newStatus: null,
      userId: 'u-1',
      username: 'alice',
      detail: { note: 'waiting on backend' },
      createdAt: '2026-12-23T14:00:00.000Z',
    })
    const user = userEvent.setup()
    renderPage(<Findings />)

    await user.click(
      await screen.findByRole('button', {
        name: /view details for cross-tenant invoice read/i,
      })
    )

    expect(await screen.findByText(/open → in remediation/i)).toBeInTheDocument()
    expect(screen.getByText(/sprint 12/)).toBeInTheDocument()

    await user.type(screen.getByLabelText(/new note/i), 'waiting on backend')
    await user.click(screen.getByRole('button', { name: /record note/i }))
    expect(mockBac.addFindingNote).toHaveBeenCalledWith(
      'f-1',
      'waiting on backend'
    )
  })

  it('queues a retest through the shared engine and lists its outcome', async () => {
    mockBac.requestRetest.mockResolvedValue(P5_RETEST)
    mockBac.listRetests.mockResolvedValue([P5_RETEST])
    const user = userEvent.setup()
    renderPage(<Findings />)

    await user.click(
      await screen.findByRole('button', {
        name: /view details for cross-tenant invoice read/i,
      })
    )
    await user.click(await screen.findByRole('button', { name: /queue retest/i }))

    expect(mockBac.requestRetest).toHaveBeenCalledWith('f-1')
    expect(await screen.findByText('fixed')).toBeInTheDocument()
    expect(
      screen.getByText(/reuses the authorized engine scoped/i)
    ).toBeInTheDocument()
  })

  it('requires a human decision before merging duplicate candidates', async () => {
    mockBac.correlationCandidates.mockResolvedValue([P5_CORRELATION])
    mockBac.decideCorrelation.mockResolvedValue({
      id: 'corr-1',
      state: 'merged',
    })
    const user = userEvent.setup()
    renderPage(<Findings />)

    expect(
      await screen.findByText(/possible duplicates \(1\)/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/nothing is merged automatically/i)
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^merge$/i }))
    expect(mockBac.decideCorrelation).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'p-1',
        canonicalId: 'f-1',
        duplicateId: 'f-2',
        decision: 'merge',
      })
    )
  })

  it('shows persisted assessment metrics with honest severity and retest data', async () => {
    mockBac.analyticsSummary.mockResolvedValue(P5_SUMMARY)
    renderPage(<Dashboard />)

    expect(
      await screen.findByText('2 confirmed findings across 1 assessment.')
    ).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '1 critical findings' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '1 high findings' })).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(screen.getByText('Baseline assessment')).toBeInTheDocument()
    expect(screen.getByText('Last assessment')).toBeInTheDocument()
  })

  it('compares two completed assessments with explicit limitations', async () => {
    mockBac.runComparison.mockResolvedValue(P5_COMPARISON)
    const user = userEvent.setup()
    renderPage(<TestRuns />)

    expect(
      await screen.findByRole('heading', { name: 'Compare Assessments' })
    ).toBeInTheDocument()
    await user.selectOptions(
      screen.getByLabelText(/baseline \(a\)/i),
      'run-baseline'
    )
    await user.selectOptions(
      screen.getByLabelText(/follow-up \(b\)/i),
      'run-followup'
    )
    await user.click(screen.getByRole('button', { name: /^compare$/i }))

    expect(mockBac.runComparison).toHaveBeenCalledWith(
      'p-1',
      'run-baseline',
      'run-followup'
    )
    expect(await screen.findByText(/new in b/i)).toBeInTheDocument()
    expect(screen.getByText('Persistent')).toBeInTheDocument()
    expect(
      screen.getByText(/differences may reflect coverage rather than fixes/i)
    ).toBeInTheDocument()
    expect(screen.getByText('1 shared')).toBeInTheDocument()
  })
})
