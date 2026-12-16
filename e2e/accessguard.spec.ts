import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

test.describe('AccessGuard E2E & Accessibility', () => {
  test('login, navigation across all 9 routes, theme persistence, mobile drawer, and axe checks', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => consoleErrors.push(err.message))

    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: /sign in to accessguard/i })).toBeVisible()

    // Check accessibility on Login page (dark & light)
    const loginAxe = await new AxeBuilder({ page }).analyze()
    expect(loginAxe.violations).toEqual([])

    // Sign in (first run: accept the Terms & Conditions agreement)
    await page.getByLabel(/username or email/i).fill('admin')
    await page.getByLabel(/^password$/i).fill('demo-pass-123')
    await page.getByRole('checkbox', { name: /terms & conditions/i }).check()
    await page.getByRole('button', { name: /sign in/i }).click()

    await expect(page).toHaveURL(/\/dashboard$/)

    // First authenticated load: cookie consent prompt appears before anything else
    await page.getByRole('button', { name: /accept all cookies/i }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await expect(page.getByText(/no scans have been run yet\./i)).toBeVisible()

    // Axe on Dashboard
    const dashboardAxe = await new AxeBuilder({ page }).analyze()
    expect(dashboardAxe.violations).toEqual([])

    // Navigate through all 9 primary routes
    const routeChecks: Array<{ label: RegExp; url: RegExp; heading: RegExp }> = [
      { label: /^projects$/i, url: /\/projects$/, heading: /^projects$/i },
      { label: /^endpoints$/i, url: /\/endpoints$/, heading: /^endpoints$/i },
      { label: /^users & roles$/i, url: /\/users-roles$/, heading: /^users & roles$/i },
      {
        label: /^test configuration$/i,
        url: /\/test-configuration$/,
        heading: /^test configuration$/i,
      },
      { label: /^test runs$/i, url: /\/test-runs$/, heading: /^test runs$/i },
      { label: /^findings$/i, url: /\/findings$/, heading: /^findings$/i },
      { label: /^reports$/i, url: /\/reports$/, heading: /^reports$/i },
      { label: /^settings$/i, url: /\/settings$/, heading: /^settings$/i },
    ]

    for (const route of routeChecks) {
      await page.getByRole('complementary', { name: /^sidebar$/i }).getByRole('link', { name: route.label }).click()
      await expect(page).toHaveURL(route.url)
      await expect(page.getByRole('heading', { name: route.heading })).toBeVisible()
    }

    // Theme switching & persistence across reload
    await page.getByRole('button', { name: /^dark/i }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.getByRole('heading', { name: /^settings$/i })).toBeVisible()

    const darkSettingsAxe = await new AxeBuilder({ page }).analyze()
    expect(darkSettingsAxe.violations).toEqual([])

    await page.getByRole('button', { name: /^light/i }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.waitForTimeout(300)
    const lightSettingsAxe = await new AxeBuilder({ page }).analyze()
    expect(lightSettingsAxe.violations).toEqual([])

    // Endpoints accessibility & filtering
    await page.getByRole('complementary', { name: /^sidebar$/i }).getByRole('link', { name: /^endpoints$/i }).click()
    await expect(page).toHaveURL(/\/endpoints$/)
    const endpointsAxe = await new AxeBuilder({ page }).analyze()
    expect(endpointsAxe.violations).toEqual([])

    // Mobile responsiveness check (375x812) - zero horizontal overflow & working mobile drawer
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { name: /^dashboard$/i })).toBeVisible()

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    )
    expect(hasHorizontalOverflow).toBe(false)

    await page.getByRole('button', { name: /open navigation menu/i }).click()
    const mobileNav = page.getByRole('dialog', { name: /mobile navigation/i })
    await expect(mobileNav).toBeVisible()
    await mobileNav.getByRole('link', { name: /^projects$/i }).click()
    await expect(page).toHaveURL(/\/projects$/)

    expect(consoleErrors).toEqual([])
  })
})
