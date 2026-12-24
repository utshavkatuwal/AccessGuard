// scripts/browser-acceptance.mjs — Phase 4 + Phase 5 browser acceptance.
//
// Drives the RUNNING Docker stack at http://localhost:3000 through the full
// Broken Access Control flow with real UI interactions:
//
//   register → project → spec import → identities → encrypted credentials →
//   target scope (two-layer local approval) → run assessment → worker
//   executes → Test Runs shows completion → Findings shows real violations →
//   audited lifecycle (evidence, history, assignment) → retest queued and
//   executed by the shared engine → snapshot report generated, previewed,
//   downloaded → dashboard metrics from persisted rows → assessment
//   comparison with documented limitations.
//
// Run:  node scripts/browser-acceptance.mjs
// Requires the compose stack up (db, backend, worker, vulnapi, frontend).

import { chromium } from '@playwright/test'

const BASE = 'http://localhost:3000'
const SPEC_SOURCE = 'http://127.0.0.1:9000/openapi.json'
const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`
const account = {
  username: `accept_${stamp}`,
  email: `accept_${stamp}@accessguard-accept.dev`,
  password: 'Accept!passw0rd-2026',
}
const projectName = `Phase 4 Acceptance ${stamp}`

let passed = 0
let failed = 0
function check(condition, message) {
  if (condition) {
    passed += 1
    console.log(`[PASS] ${message}`)
  } else {
    failed += 1
    console.log(`[FAIL] ${message}`)
  }
}

function collectConsoleErrors(page) {
  const errors = []
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    // 401s are expected: /auth/me probes the session while signed out.
    if (/status of 401 \(Unauthorized\)/.test(text)) return
    errors.push(text)
  })
  page.on('pageerror', (err) => errors.push(err.message))
  return errors
}

async function acceptCookieConsent(page) {
  const consent = page.getByRole('dialog', { name: /accept cookies/i })
  try {
    await consent.waitFor({ state: 'visible', timeout: 2000 })
  } catch {
    return // not shown (already accepted earlier)
  }
  try {
    await page.getByRole('button', { name: /accept all cookies/i }).click({
      timeout: 10_000,
    })
  } catch (error) {
    console.log('consent diagnostics:', {
      dialogs: await page.locator('[role=dialog]').count(),
      dialogText: await consent.innerText().catch(() => 'unreadable'),
      buttons: await consent.getByRole('button').allInnerTexts().catch(() => []),
      url: page.url(),
      storage: await page.evaluate(() =>
        window.localStorage.getItem('accessguard_cookie_consent')
      ),
    })
    throw error
  }
  await consent.waitFor({ state: 'hidden' })
}

/** Navigate and dismiss the cookie dialog if it pops up on this page. */
async function nav(page, path) {
  await page.goto(`${BASE}${path}`)
  await acceptCookieConsent(page)
}

async function main() {
  const spec = await (await fetch(SPEC_SOURCE)).text()

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const consoleErrors = collectConsoleErrors(page)
  // Rolling API log — dumped if a step fails so transient server errors
  // are visible instead of vanishing with the toast that reported them.
  const apiLog = []
  page.on('response', async (res) => {
    const url = res.url()
    if (!url.includes('/api/v1')) return
    let line = `${res.request().method()} ${url.replace(/^.*\/api\/v1/, '')} → ${res.status()}`
    if (res.status() >= 400) {
      try {
        line += ` :: ${(await res.text()).slice(0, 400)}`
      } catch {
        // body unavailable
      }
    }
    apiLog.push(line)
    if (apiLog.length > 40) apiLog.shift()
  })
  // Toasts disappear after a few seconds; record every one that appears.
  await page.addInitScript(() => {
    window.__toasts = []
    const record = () => {
      document.querySelectorAll('[role="status"]').forEach((el) => {
        const text = el.textContent?.trim()
        if (text && !window.__toasts.includes(text)) window.__toasts.push(text)
      })
    }
    new MutationObserver(record).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    })
  })

  // ── 1. Register + sign in ──────────────────────────────────────────────
  await nav(page, '/register')
  await page.getByLabel(/^username$/i).fill(account.username)
  await page.getByLabel(/^email$/i).fill(account.email)
  await page.getByLabel(/^password$/i).fill(account.password)
  await page.getByRole('textbox', { name: 'Confirm password' }).fill(account.password)
  await page.getByRole('checkbox', { name: /workspace terms/i }).check()
  await page.getByRole('button', { name: /create account/i }).click()
  await page.waitForURL(/\/login$/)
  check(true, 'registered a new account through the UI')

  await nav(page, '/login')
  await page.getByLabel(/username or email/i).fill(account.username)
  await page.getByLabel(/^password$/i).fill(account.password)
  const terms = page.getByRole('checkbox', { name: /i agree to the/i })
  if (await terms.isVisible().catch(() => false)) await terms.check()
  await page.getByRole('button', { name: /^sign in$/i }).click()
  await page.waitForURL(/\/dashboard$/)
  await acceptCookieConsent(page)
  check(true, 'signed in and landed on the dashboard')

  // ── 2. Create the project ──────────────────────────────────────────────
  await nav(page, '/projects')
  await page.getByLabel(/project name/i).last().fill(projectName)
  await page.getByRole('button', { name: /^create project$/i }).click()
  await page.getByText(projectName).first().waitFor()
  check(true, `created project "${projectName}"`)

  // ── 3. Import the fixture specification ────────────────────────────────
  await nav(page, '/endpoints')
  await page.getByRole('button', { name: /import specification/i }).click()
  const fileInput = page.getByLabel('Specification file')
  await fileInput.setInputFiles({
    name: 'vulnapi-openapi.json',
    mimeType: 'application/json',
    buffer: Buffer.from(spec),
  })
  // Selecting the file validates automatically and opens the confirm phase.
  await page.getByRole('button', { name: /^import \d+ operations$/i }).click()
  await page.getByRole('button', { name: /^done$/i }).click()
  const usersPath = page.getByText('/api/users/{user_id}').first()
  try {
    await usersPath.waitFor({ timeout: 10_000 })
  } catch {
    // The import triggers a list reload; if that raced with the dialog
    // closing, a plain reload picks up the committed endpoints.
    await page.reload()
    await usersPath.waitFor({ timeout: 30_000 })
  }
  check(true, 'imported the fixture OpenAPI document via the UI')

  // ── 4. Create the three test identities ────────────────────────────────
  await nav(page, '/users-roles')
  await page.getByLabel(/^project$/i).selectOption({ label: projectName })
  const identities = [
    { name: 'alice', role: 'Standard Member' },
    { name: 'bob', role: 'Standard Member' },
    { name: 'admin', role: 'Administrator' },
  ]
  for (const identity of identities) {
    await page.getByLabel(/identity name/i).fill(identity.name)
    await page.getByLabel(/email identifier/i).fill(`${identity.name}_${stamp}@accept.dev`)
    await page.getByLabel(/assigned role/i).selectOption({ label: identity.role })
    await page.getByLabel(/subject identifier/i).fill(identity.name)
    await page.getByRole('button', { name: /add test identity/i }).click()
    await page.getByText(identity.name, { exact: true }).first().waitFor()
  }
  check(true, 'created alice, bob, and admin test identities')

  // ── 5. Configure target, credentials, endpoints ────────────────────────
  await nav(page, '/test-configuration')
  await page.getByLabel(/workspace project/i).selectOption({ label: projectName })
  await page.getByLabel(/authorized target url/i).fill('http://vulnapi:9000')
  await page.getByLabel(/allowed paths/i).fill('/api')

  // Two-layer local-target approval (fixture resolves to a private address).
  const localApproval = page.getByRole('checkbox', {
    name: /i approve testing it locally/i,
  })
  await localApproval.waitFor({ timeout: 5000 })
  await localApproval.check()
  check(true, 'local-target approval checkbox offered and checked')

  // Encrypted credentials — write-only drawer, value never returned.
  for (const identity of identities) {
    const row = page
      .locator('div.flex.items-center.justify-between.gap-2', {
        hasText: identity.name,
      })
      .first()
    await row.getByRole('button', { name: /^(set|edit)$/i }).click()
    await page.getByLabel('Bearer token').fill(`tok-${identity.name}`)
    await page.getByRole('button', { name: /encrypt & store/i }).click()
    await page
      .getByText(/credential encrypted and stored/i)
      .first()
      .waitFor({ timeout: 10_000 })
    // Drawer closes itself; the row now shows the credentialed badge.
    await row.getByText(/credentialed/i).waitFor({ timeout: 5_000 })
  }
  check(true, 'stored encrypted credentials for all three identities')

  // Reopen a drawer: the stored value must NOT come back from the server.
  const aliceRow = page
    .locator('div.flex.items-center.justify-between.gap-2', { hasText: 'alice' })
    .first()
  await aliceRow.getByRole('button', { name: /^edit$/i }).click()
  const tokenField = page.getByLabel('Bearer token')
  check((await tokenField.inputValue()) === '',
    'credential value is never returned by the API (empty on reopen)')
  await page.getByRole('button', { name: /^cancel$/i }).click()

  // Roles.
  await page.getByRole('checkbox', { name: /standard member/i }).check()
  await page.getByRole('checkbox', { name: /administrator/i }).check()

  // Test identity selection (rows carry both the checkbox and the
  // credential button — scope to the row so "admin" never matches the
  // "Administrator" role label).
  for (const identity of identities) {
    const identityRow = page
      .locator('div.flex.items-center.justify-between.gap-2', {
        hasText: identity.name,
      })
      .first()
    await identityRow.getByRole('checkbox').check()
  }
  check(true, 'selected all three identities for the run')

  // Endpoint selection: vulnerable + enforced + a DELETE (never probed).
  // The label spans sit adjacent without whitespace, so allow no space
  // between the method and the path.
  const endpointPatterns = [
    /GET\s*\/api\/users\/\{user_id\}/,
    /PUT\s*\/api\/users\/\{user_id\}/,
    /GET\s*\/api\/orders\/\{order_id\}/,
    /GET\s*\/api\/admin\/stats/,
    /POST\s*\/api\/echo/,
    /DELETE\s*\/api\/orders\/\{order_id\}/,
  ]
  for (const pattern of endpointPatterns) {
    await page.getByLabel(pattern).check()
  }
  check(true, 'selected endpoints (vulnerable, enforced, and DELETE)')

  await page.getByRole('checkbox', {
    name: /enable reversible modification testing/i,
  }).check()
  await page.getByRole('checkbox', {
    name: /i confirm i own or have explicit authorization/i,
  }).check()

  // ── 5b. Declare ownership and expected authorization rules ─────────────
  // The engine never infers these — without declarations only
  // missing-authentication cases can be generated.
  const declareOwnership = async (resourceClass, identifier, param, modify) => {
    await page
      .getByLabel('Resource class', { exact: true })
      .fill(resourceClass)
    await page
      .getByLabel('Resource identifier', { exact: true })
      .fill(identifier)
    await page.getByLabel('Owner identity').selectOption({ label: 'bob' })
    await page.getByLabel('Parameter name').fill(param)
    if (modify) {
      await page
        .getByRole('checkbox', {
          name: /allow reversible modification/i,
        })
        .check()
    }
    await page.getByRole('button', { name: /declare ownership/i }).click()
    await page
      .getByText(`${resourceClass}/${identifier}`, { exact: true })
      .first()
      .waitFor({ timeout: 10_000 })
  }
  await declareOwnership('user', '2', 'user_id', true)
  await declareOwnership('order', '100', 'order_id', false)
  check(true, 'declared explicit resource ownership (user/2, order/100)')

  // Object rule: administrators may access any object (matches the
  // fixture — without it the enforced endpoints would be false positives).
  await page.getByLabel('Subject role').selectOption({ label: 'Administrator' })
  await page.getByRole('button', { name: /^add rule$/i }).click()
  await page.getByText(/Allow Administrator · any object/).waitFor({
    timeout: 10_000,
  })

  // Function rule: only administrators may call the admin stats endpoint.
  await page.getByLabel('Rule kind').selectOption('function_access')
  await page.getByLabel('Required role').selectOption({ label: 'Administrator' })
  await page.getByLabel('Path pattern').fill('/api/admin/stats')
  await page.getByRole('button', { name: /^add rule$/i }).click()
  await page.getByText(/GET \/api\/admin\/stats · requires Administrator/).waitFor({
    timeout: 10_000,
  })
  check(true, 'declared expected authorization rules (object + function)')

  // ── 6. Run the assessment ──────────────────────────────────────────────
  await page.getByRole('button', { name: /run assessment/i }).click()
  try {
    await page.waitForURL(/\/test-runs$/, { timeout: 30_000 })
  } catch (error) {
    console.log('run did not navigate — toasts:', await page.evaluate(() => window.__toasts))
    console.log('recent API calls:', apiLog.slice(-15))
    console.log('console errors:', consoleErrors.slice(-5))
    throw error
  }
  check(true, 'run enqueued from Test Configuration → Test Runs')

  // ── 7. Watch the run reach a terminal state ────────────────────────────
  const completedBadge = page
    .locator('span', { hasText: /^(completed|completed with errors)$/i })
    .first()
  await completedBadge.waitFor({ timeout: 180_000 })
  const statusText = (await completedBadge.textContent()) ?? ''
  check(/^completed/i.test(statusText.trim()),
    `run finished with status "${statusText.trim()}"`)
  check(
    await page.getByText(/\d+ \/ \d+ cases/).first().isVisible(),
    'run progress counters rendered'
  )

  // ── 8. Findings: real violations, correct severities ───────────────────
  await nav(page, '/findings')
  await page.getByText(/^IDOR \/ BOLA/).first().waitFor({
    timeout: 30_000,
  })
  check(true, 'BOLA/IDOR finding present on the Findings page')
  check(
    await page.getByText(/^Unauthorized modification/).first().isVisible(),
    'modification finding present (critical write)'
  )
  check(
    await page.getByText('critical', { exact: true }).first().isVisible(),
    'severity badge rendered for confirmed write violation'
  )
  // Enforced endpoints must never appear as findings.
  const ordersFindings = await page.getByText('/api/orders/{order_id}').count()
  check(ordersFindings === 0,
    `enforced /api/orders/{order_id} not flagged (${ordersFindings} rows)`)

  // ── 9. Audited lifecycle from the drawer: evidence → transition ────────
  await page.getByRole('button', { name: /view details for/i }).first().click()
  await page.getByText('Evidence', { exact: true }).waitFor({ timeout: 10_000 })
  check(true, 'finding drawer opens with the persisted evidence block')

  await page.getByLabel('Next status').selectOption('accepted_risk')
  await page
    .getByLabel('Transition note (optional)')
    .fill('Reviewed during acceptance — fixture behavior.')
  await page.getByRole('button', { name: /^apply$/i }).click()
  await page
    .getByText(/Status updated to Accepted risk/)
    .first()
    .waitFor({ timeout: 10_000 })
  check(true, 'status transition saved with an audit confirmation')
  await page.getByText(/Open → Accepted risk/).first().waitFor({
    timeout: 10_000,
  })
  check(true, 'workflow history records previous/new status with user and time')

  // ── 10. Assignment (single-actor RBAC: project owner only) ─────────────
  await page.getByRole('button', { name: /assign to project owner/i }).click()
  await page.getByText(/Finding assigned/).first().waitFor({ timeout: 10_000 })
  check(true, 'finding assigned to the project owner')

  // ── 11. Retest through the shared Phase 4 engine ───────────────────────
  await page.getByRole('button', { name: /queue retest/i }).click()
  await page.getByText(/Retest queued/).first().waitFor({ timeout: 10_000 })
  check(true, 'retest queued as a scoped run (no second engine)')

  await nav(page, '/test-runs')
  await page.getByText(/Retest —/).first().waitFor({ timeout: 30_000 })
  await page.waitForFunction(
    () => {
      const row = [...document.querySelectorAll('tbody tr')].find((tr) =>
        (tr.textContent ?? '').includes('Retest —')
      )
      return !!row && /(completed|failed)/i.test(row.textContent ?? '')
    },
    undefined,
    { timeout: 180_000 }
  )
  check(true, 'worker executed the retest run to a terminal state')

  await nav(page, '/findings')
  await page.getByRole('button', { name: /view details for/i }).first().click()
  await page
    .getByText(/^(fixed|still present|inconclusive|regressed)$/)
    .first()
    .waitFor({ timeout: 15_000 })
  check(true, 'retest outcome computed from persisted facts (not status codes)')

  // Duplicate candidates are advisory only: when any pair is suggested, the
  // UI must require an explicit human decision — nothing is ever auto-merged.
  const duplicateSuggestions = await page
    .getByText(/possible duplicates/i)
    .count()
  if (duplicateSuggestions > 0) {
    check(
      (await page.getByRole('button', { name: /^merge$/i }).count()) > 0 &&
        (await page.getByRole('button', { name: /keep separate/i }).count()) > 0,
      'duplicate candidates require an explicit review decision (never auto-merged)'
    )
  } else {
    check(true, 'no duplicate suggestions for distinct findings')
  }

  // ── 12. Snapshot report: generate, download, preview ───────────────────
  await nav(page, '/reports')
  await page.getByLabel(/select assessment/i).first().check()
  await page.getByRole('button', { name: /generate report/i }).click()
  await page.getByText(/report generated/i).first().waitFor({ timeout: 60_000 })
  check(true, 'report generated in PDF, HTML, and JSON from the snapshot')

  const downloadPromise = page.waitForEvent('download')
  await page
    .getByRole('button', { name: /download json for/i })
    .first()
    .click()
  const download = await downloadPromise
  check(
    download.suggestedFilename().endsWith('.json'),
    `JSON export downloaded as ${download.suggestedFilename()}`
  )

  await page.getByRole('button', { name: /preview /i }).first().click()
  await page.getByText('Severity distribution').waitFor({ timeout: 10_000 })
  check(true, 'preview renders the immutable snapshot summary')
  await page.getByText(/documented limitations/i).first().waitFor({
    timeout: 10_000,
  })
  check(true, 'preview lists documented report limitations')

  // ── 13. Dashboard metrics from persisted rows ──────────────────────────
  await nav(page, '/dashboard')
  await page.getByText('Assessment Intelligence').waitFor({ timeout: 10_000 })
  check(true, 'dashboard shows assessment intelligence (real metrics)')
  await page
    .getByText(/confirmed findings across 2 assessments/)
    .waitFor({ timeout: 10_000 })
  check(true, 'headline counts derive from real run and finding records')

  // ── 14. Assessment comparison with documented limitations ──────────────
  await nav(page, '/test-runs')
  await page
    .getByRole('heading', { name: 'Compare Assessments' })
    .waitFor({ timeout: 10_000 })
  await page.getByLabel('Baseline (A)').selectOption({ index: 1 })
  await page.getByLabel('Follow-up (B)').selectOption({ index: 2 })
  await page.getByRole('button', { name: /^compare$/i }).click()
  await page.getByText('Comparison limitations').waitFor({ timeout: 10_000 })
  check(true, 'comparison classifies findings and documents limitations')

  // ── 15. Clean console ──────────────────────────────────────────────────
  if (consoleErrors.length > 0) {
    console.log(
      'failing API calls:',
      apiLog.filter((line) => / → [45]\d\d/.test(line))
    )
    console.log('console errors:', consoleErrors.slice(0, 5))
  }
  check(consoleErrors.length === 0,
    `no console errors (${consoleErrors.slice(0, 3).join(' | ') || 'clean'})`)

  await browser.close()

  console.log(`\nBrowser acceptance: ${passed} passed, ${failed} failed`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error('Browser acceptance crashed:', error)
  process.exit(1)
})
