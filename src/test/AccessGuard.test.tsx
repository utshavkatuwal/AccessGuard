import { MemoryRouter } from 'react-router-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { AuthProvider } from '@/contexts/AuthContext'
import { WorkspaceProvider } from '@/contexts/WorkspaceContext'
import { ToastProvider } from '@/components/feedback/Toast'
import { AppRoutes } from '@/App'

function renderApp(initialEntries: string[] = ['/']) {
  return render(
    <ThemeProvider>
      <AuthProvider>
        <WorkspaceProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={initialEntries}>
              <AppRoutes />
            </MemoryRouter>
          </ToastProvider>
        </WorkspaceProvider>
      </AuthProvider>
    </ThemeProvider>
  )
}

async function signInAsAdmin(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/username or email/i), 'admin')
  await user.type(screen.getByLabelText(/^password$/i), 'testpass123')
  await user.click(screen.getByRole('button', { name: /sign in/i }))
  await screen.findByRole('heading', { name: /^dashboard$/i })
}

describe('AccessGuard Phase 1 Frontend', () => {
  it('redirects unauthenticated users to /login and protects app routes', async () => {
    renderApp(['/projects'])
    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
  })

  it('validates login inputs and signs in with demo mock user', async () => {
    const user = userEvent.setup()
    renderApp(['/login'])

    await user.click(screen.getByRole('button', { name: /sign in/i }))
    expect(
      await screen.findByText(/enter your username or email address/i)
    ).toBeInTheDocument()

    await signInAsAdmin(user)
    expect(screen.getByText(/no scans have been run yet\./i)).toBeInTheDocument()
  })

  it('validates registration form and registers a new mock account', async () => {
    const user = userEvent.setup()
    renderApp(['/register'])

    await user.type(screen.getByLabelText(/^username$/i), 'sec_tester')
    await user.type(screen.getByLabelText(/^email$/i), 'sec@example.com')
    await user.type(screen.getByLabelText(/^password$/i), 'StrongPass123')
    await user.type(screen.getByLabelText(/^confirm password$/i), 'Mismatch123')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument()

    await user.clear(screen.getByLabelText(/^confirm password$/i))
    await user.type(screen.getByLabelText(/^confirm password$/i), 'StrongPass123')
    await user.click(screen.getByRole('button', { name: /create account/i }))

    expect(
      await screen.findByText(/account created in the local mock store/i)
    ).toBeInTheDocument()
  })

  it('supports creating, editing, and deleting projects with confirmation', async () => {
    const user = userEvent.setup()
    renderApp(['/login'])
    await signInAsAdmin(user)

    const sidebar = screen.getByRole('complementary', { name: /^sidebar$/i })
    await user.click(within(sidebar).getByRole('link', { name: /^projects$/i }))
    await screen.findByRole('heading', { name: /^projects$/i })

    await user.type(screen.getByLabelText(/project name/i), 'Payments Gateway API')
    await user.type(screen.getByLabelText(/target url/i), 'https://payments.example.invalid')
    await user.click(screen.getByRole('button', { name: /create project/i }))

    expect(await screen.findByText('Payments Gateway API')).toBeInTheDocument()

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
  })

  it('filters and sorts sample endpoints table', async () => {
    const user = userEvent.setup()
    renderApp(['/login'])
    await signInAsAdmin(user)

    const sidebar = screen.getByRole('complementary', { name: /^sidebar$/i })
    await user.click(within(sidebar).getByRole('link', { name: /^endpoints$/i }))
    await screen.findByRole('heading', { name: /^endpoints$/i })

    await user.type(screen.getByLabelText(/search endpoints/i), 'orders')
    expect(screen.getByText('/api/v1/orders/{orderId}')).toBeInTheDocument()
    expect(screen.queryByText('/api/v1/auth/login')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /reset filters/i }))
    await user.selectOptions(screen.getByLabelText(/filter by http method/i), 'DELETE')
    expect(screen.getByText('/api/v1/admin/roles/{roleId}')).toBeInTheDocument()
    expect(screen.queryByText('/api/v1/users')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /reset filters/i }))
    await user.click(screen.getByRole('button', { name: /risk level/i }))
    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows.length).toBeGreaterThan(2)
  })

  it('toggles sidebar collapse, switches and persists themes, and signs out', async () => {
    const user = userEvent.setup()
    renderApp(['/login'])
    await signInAsAdmin(user)

    const collapseBtn = screen.getByRole('button', { name: /collapse sidebar/i })
    await user.click(collapseBtn)
    expect(
      screen.getByRole('button', { name: /expand sidebar/i })
    ).toBeInTheDocument()

    const sidebar = screen.getByRole('complementary', { name: /^sidebar$/i })
    await user.click(within(sidebar).getByRole('link', { name: /^settings$/i }))
    await screen.findByRole('heading', { name: /^settings$/i })

    await user.click(screen.getByRole('button', { name: /^dark/i }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(window.localStorage.getItem('accessguard-theme-preference')).toBe('dark')

    await user.click(screen.getByRole('button', { name: /^light/i }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(window.localStorage.getItem('accessguard-theme-preference')).toBe('light')

    await user.click(screen.getByRole('button', { name: /admin/i }))
    await user.click(screen.getByRole('menuitem', { name: /sign out/i }))
    expect(
      await screen.findByRole('heading', { name: /sign in to accessguard/i })
    ).toBeInTheDocument()
  })
})
