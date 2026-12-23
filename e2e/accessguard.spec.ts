import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const APP_ROUTES = [
  '/dashboard',
  '/projects',
  '/endpoints',
  '/users-roles',
  '/test-configuration',
  '/test-runs',
  '/findings',
  '/reports',
  '/settings',
]

// Fresh credentials per run: the e2e database persists, so nothing here can
// collide with an earlier run or depend on pre-seeded records.
const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`
const ACCOUNT = {
  username: `e2e_${runId}`,
  // Not a reserved TLD: the backend validates registration emails with
  // pydantic's EmailStr, which rejects .test/.invalid/.example domains.
  email: `e2e_${runId}@accessguard-e2e.dev`,
  password: 'E2e!passw0rd-2026',
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    // 401s are expected: /auth/me probes the session on every signed-out
    // page load, and the suite deliberately attempts one bad sign-in.
    if (/status of 401 \(Unauthorized\)/.test(text)) return
    errors.push(text)
  })
  page.on('pageerror', (err) => errors.push(err.message))
  return errors
}

async function acceptCookieConsent(page: Page) {
  const consent = page.getByRole('dialog', { name: /accept cookies/i })
  // The prompt renders a beat after the first authenticated navigation —
  // wait briefly for it instead of checking visibility once and missing it.
  const appeared = await consent
    .waitFor({ state: 'visible', timeout: 2_500 })
    .then(() => true)
    .catch(() => false)
  if (appeared) {
    await page.getByRole('button', { name: /accept all cookies/i }).click()
    await expect(consent).toBeHidden()
  }
}

/** Waits for the route to render, then asserts a fully clean axe pass. */
async function axeCheck(page: Page) {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
}

async function registerAccount(page: Page, account: typeof ACCOUNT) {
  await page.goto('/register')
  await page.getByLabel(/^username$/i).fill(account.username)
  await page.getByLabel(/^email$/i).fill(account.email)
  await page.getByLabel(/^password$/i).fill(account.password)
  await page
    .getByRole('textbox', { name: 'Confirm password' })
    .fill(account.password)
  await page.getByRole('checkbox', { name: /workspace terms/i }).check()
  await page.getByRole('button', { name: /create account/i }).click()
  await expect(page).toHaveURL(/\/login$/)
}

async function signIn(
  page: Page,
  password: string,
  account: typeof ACCOUNT = ACCOUNT
) {
  await page.goto('/login')
  await page.getByLabel(/username or email/i).fill(account.username)
  await page.getByLabel(/^password$/i).fill(password)
  // First sign-in of the browser profile requires the terms acknowledgement.
  const terms = page.getByRole('checkbox', { name: /i agree to the/i })
  if (await terms.isVisible().catch(() => false)) {
    await terms.check()
  }
  await page.getByRole('button', { name: /^sign in$/i }).click()
}

test.describe('AccessGuard E2E', () => {
  test('signed-out surfaces: login wall, enabled auth forms, legal pages, themes, axe', async ({
    page,
  }) => {
    const consoleErrors = collectConsoleErrors(page)

    // Root lands on the sign-in screen.
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    await expect(
      page.getByRole('heading', { name: /sign in to accessguard/i })
    ).toBeVisible()

    // The backend is configured for e2e, so sign-in is live — and there are
    // still no demo credentials or fabricated accounts anywhere.
    await expect(page.getByLabel(/username or email/i)).toBeEnabled()
    await expect(page.getByLabel(/^password$/i)).toBeEnabled()
    expect(page.getByText(/backend is not connected/i)).toHaveCount(0)
    expect(page.getByText(/demo/i)).toHaveCount(0)

    // A wrong password is rejected with a generic message (no user enumeration).
    await page.getByLabel(/username or email/i).fill(ACCOUNT.username)
    await page.getByLabel(/^password$/i).fill('definitely-not-the-password')
    await page.getByRole('button', { name: /^sign in$/i }).click()
    const alert = page.getByRole('alert')
    await expect(alert).toBeVisible()
    const alertText = (await alert.textContent()) ?? ''
    expect(alertText.toLowerCase()).not.toContain(ACCOUNT.username)
    expect(alertText.toLowerCase()).not.toContain('no user')
    await expect(page).toHaveURL(/\/login$/)

    // Axe on Login in both themes (reload so colors settle before analysis).
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => {
        localStorage.setItem('accessguard-theme-preference', t)
      }, theme)
      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await axeCheck(page)
    }

    // Every application route sits behind the login wall.
    for (const route of APP_ROUTES) {
      await page.goto(route)
      await expect(page).toHaveURL(/\/login$/)
    }

    // Account creation is offered (backend configured) but not pre-filled.
    await page.goto('/register')
    await expect(
      page.getByRole('heading', { name: /create your account/i })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /create account/i })).toBeEnabled()
    await expect(page.getByLabel(/^username$/i)).toHaveValue('')
    expect(page.getByText(/mock/i)).toHaveCount(0)
    await axeCheck(page)

    // Legal pages are public and free of demo-account and mock-data references.
    await page.goto('/terms')
    await expect(
      page.getByRole('heading', { name: /terms & conditions/i })
    ).toBeVisible()
    expect(page.getByText(/built-in demo account/i)).toHaveCount(0)
    await axeCheck(page)

    await page.goto('/cookies')
    await expect(page.getByRole('heading', { name: /cookie policy/i })).toBeVisible()
    expect(page.getByText('accessguard_mock_user')).toHaveCount(0)
    expect(page.getByText('accessguard_remember_me')).toHaveCount(0)
    await axeCheck(page)

    // Theme switching from the public chrome persists across a reload.
    await page.evaluate(() => {
      localStorage.setItem('accessguard-theme-preference', 'light')
      document.documentElement.setAttribute('data-theme', 'light')
      document.documentElement.style.colorScheme = 'light'
    })
    await page.reload()
    await page.getByRole('button', { name: /switch theme/i }).first().click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    expect(
      await page.evaluate(() =>
        localStorage.getItem('accessguard-theme-preference')
      )
    ).toBe('dark')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // Mobile (375x812): no horizontal overflow and a clean axe pass.
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/login')
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    )
    expect(hasHorizontalOverflow).toBe(false)
    await axeCheck(page)

    expect(consoleErrors).toEqual([])
  })

  test('register, sign in, persist records, sign out, sign back in', async ({
    page,
  }) => {
    test.slow() // full round trip against a real database
    const consoleErrors = collectConsoleErrors(page)

    // --- Register a brand-new account -------------------------------
    await registerAccount(page, ACCOUNT)
    await expect(page.getByRole('status')).toHaveText(/account created/i)

    // --- Sign in for the first time ---------------------------------
    await signIn(page, ACCOUNT.password)
    await expect(page).toHaveURL(/\/dashboard$/)
    await acceptCookieConsent(page)
    await expect(
      page.getByRole('heading', { name: /no scans have been run yet\./i })
    ).toBeVisible()

    // Session cookie is HttpOnly: JS cannot read the session token.
    const cookies = await page.context().cookies()
    const session = cookies.find((c) => c.name === 'accessguard_session')
    expect(session, 'session cookie must exist').toBeTruthy()
    expect(session!.httpOnly).toBe(true)
    expect(
      await page.evaluate(() => document.cookie),
      'session cookie must not be JS-readable'
    ).not.toContain('accessguard_session')

    // --- Create a project (persisted to the database) ---------------
    const projectName = `E2E Project ${runId}`
    await page.goto('/projects')
    await expect(page.getByText(/no projects have been created\./i)).toBeVisible()

    const createPanel = page.getByRole('heading', {
      name: /create project/i,
    })
    await expect(createPanel).toBeVisible()
    await page
      .getByLabel(/project name/i)
      .last()
      .fill(projectName)
    await page
      .getByRole('button', { name: /^create project$/i })
      .click()
    await expect(page.getByText(projectName).first()).toBeVisible()

    // A full reload proves the record came back from the server, not memory.
    await page.reload()
    await expect(page.getByText(projectName).first()).toBeVisible()

    // --- Add a test identity scoped to that project ------------------
    const identityName = `E2E Peer ${runId}`
    await page.goto('/users-roles')
    await page.getByLabel(/^project$/i).selectOption({ label: projectName })
    await page.getByLabel(/identity name/i).fill(identityName)
    await page
      .getByLabel(/email identifier/i)
      .fill(`peer_${runId}@accessguard.test`)
    await page
      .getByLabel(/assigned role/i)
      .selectOption({ index: 1 })
    await page
      .getByLabel(/subject identifier/i)
      .fill(`usr_e2e_${runId}`)
    await page.getByRole('button', { name: /add test identity/i }).click()
    await expect(page.getByText(identityName).first()).toBeVisible()

    await page.reload()
    await expect(page.getByText(identityName).first()).toBeVisible()

    // Authenticated axe pass on the two data-heavy pages.
    await axeCheck(page)
    await page.goto('/projects')
    await axeCheck(page)

    // --- Sign out: the session is revoked server-side ----------------
    await page.getByRole('button', { name: new RegExp(ACCOUNT.username, 'i') }).click()
    await page.getByRole('menuitem', { name: /sign out/i }).click()
    await expect(page).toHaveURL(/\/login$/)

    // The login wall holds after logout.
    for (const route of ['/dashboard', '/projects', '/users-roles']) {
      await page.goto(route)
      await expect(page).toHaveURL(/\/login$/)
    }

    // --- Sign back in: the same records are still there --------------
    await signIn(page, ACCOUNT.password)
    await expect(page).toHaveURL(/\/dashboard$/)
    await acceptCookieConsent(page)

    await page.goto('/projects')
    await expect(page.getByText(projectName).first()).toBeVisible()
    await page.goto('/users-roles')
    await expect(page.getByText(identityName).first()).toBeVisible()

    expect(consoleErrors).toEqual([])
  })

  test('session survives refresh and navigation; revoked sessions return to sign-in', async ({
    page,
  }) => {
    test.slow()
    const consoleErrors = collectConsoleErrors(page)

    // Its own account, so this run never depends on another test's data.
    const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`
    const account = {
      username: `e2e_s_${run}`,
      email: `e2e_s_${run}@accessguard-e2e.dev`,
      password: 'E2e!passw0rd-2026',
    }

    await registerAccount(page, account)
    await signIn(page, account.password, account)
    await expect(page).toHaveURL(/\/dashboard$/)
    await acceptCookieConsent(page)

    // Regression for the recurring "Session expired" report: the browser must
    // actually store the cookie. It used to be dropped because the UI origin
    // and the API origin were cross-site while the cookie was SameSite=Lax,
    // so every workspace call went out cookie-less and came back 401.
    const jar = await page.context().cookies()
    const session = jar.find((c) => c.name === 'accessguard_session')
    expect(session, 'session cookie must be stored by the browser').toBeTruthy()
    expect(session!.sameSite).toBe('Lax')
    expect(
      await page.evaluate(() => document.cookie),
      'session cookie must stay HttpOnly'
    ).not.toContain('accessguard_session')

    // Navigation across every protected route: correct page, no expired plate.
    for (const route of APP_ROUTES) {
      await page.goto(route)
      await expect(page).toHaveURL(new RegExp(`${route}$`))
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      expect(
        await page.getByText(/session expired|session has expired/i).count(),
        `no expired-session message on ${route}`
      ).toBe(0)
    }

    // A refresh restores the session from the cookie alone.
    await page.goto('/projects')
    await page.reload()
    await expect(page).toHaveURL(/\/projects$/)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    expect(await page.getByText(/session expired/i).count()).toBe(0)

    // Logout revokes server-side. Replaying the old cookie must be refused
    // and land on sign-in — not on an expired-session plate.
    const staleToken = session!.value
    await page
      .getByRole('button', { name: new RegExp(account.username, 'i') })
      .click()
    await page.getByRole('menuitem', { name: /sign out/i }).click()
    await expect(page).toHaveURL(/\/login$/)

    await page.context().addCookies([
      {
        name: 'accessguard_session',
        value: staleToken,
        domain: '127.0.0.1',
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      },
    ])
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login$/)
    expect(await page.getByText(/session expired/i).count()).toBe(0)

    expect(consoleErrors).toEqual([])
  })
})
