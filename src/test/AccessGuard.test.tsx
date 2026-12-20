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
import type { Project, RoleDefinition, TestIdentity, User } from '@/types'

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

import * as authService from '@/services/authService'
import * as identitiesService from '@/services/identitiesService'
import * as projectsService from '@/services/projectsService'
import * as rolesService from '@/services/rolesService'
import * as targetsService from '@/services/targetsService'

const mockAuth = vi.mocked(authService)
const mockProjects = vi.mocked(projectsService)
const mockRoles = vi.mocked(rolesService)
const mockIdentities = vi.mocked(identitiesService)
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

  it('starts with no endpoints and supports adding and filtering them', async () => {
    const user = userEvent.setup()
    renderPage(<Endpoints />)

    expect(
      await screen.findByText(/no endpoints discovered yet\./i)
    ).toBeInTheDocument()

    // Add two endpoints through the form.
    await user.type(screen.getByLabelText(/endpoint path/i), '/api/v1/orders')
    await user.click(screen.getByRole('button', { name: /^add endpoint$/i }))
    expect(await screen.findByText('/api/v1/orders')).toBeInTheDocument()

    await user.type(screen.getByLabelText(/endpoint path/i), '/api/v1/users')
    await user.click(screen.getByRole('button', { name: /^add endpoint$/i }))
    expect(await screen.findByText('/api/v1/users')).toBeInTheDocument()

    // Search narrows the table, reset restores it.
    await user.type(screen.getByLabelText(/search endpoints/i), 'orders')
    expect(screen.getByText('/api/v1/orders')).toBeInTheDocument()
    expect(screen.queryByText('/api/v1/users')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /reset filters/i }))
    expect(screen.getByText('/api/v1/users')).toBeInTheDocument()
    expect(screen.getByText('Showing 2 of 2 endpoints')).toBeInTheDocument()
  })

  it('renders empty states for test runs, findings, and reports', async () => {
    renderPage(<TestRuns />)
    expect(await screen.findByText(/no test runs available\./i)).toBeInTheDocument()

    renderPage(<Findings />)
    expect(await screen.findByText(/no findings recorded\./i)).toBeInTheDocument()

    renderPage(<Reports />)
    expect(await screen.findByText(/no reports generated\./i)).toBeInTheDocument()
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
