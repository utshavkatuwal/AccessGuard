import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE = 'http://localhost:5173';
const routes = ['/dashboard', '/projects', '/endpoints', '/users-roles', '/test-configuration', '/test-runs', '/findings', '/reports', '/settings'];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
let total = 0;

const check = async (label) => {
  const res = await new AxeBuilder({ page }).analyze();
  for (const v of res.violations) {
    total++;
    console.log(`FAIL ${label} :: ${v.id} (${v.impact}) :: ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`);
    for (const n of v.nodes.slice(0, 3)) console.log(`     ${(n.failureSummary || '').split('\n').slice(-1)[0]}`);
  }
};

// logged-out pages
for (const p of ['/login', '/register']) {
  await page.goto(BASE + p, { waitUntil: 'networkidle' });
  await check(p);
}

// log in
await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.getByLabel(/username or email/i).fill('admin');
await page.getByLabel(/^password$/i).fill('demo');
await page.getByRole('button', { name: /^sign in$/i }).click();
await page.waitForURL(/dashboard/);

for (const theme of ['light', 'dark']) {
  await page.evaluate((t) => {
    localStorage.setItem('accessguard-theme-preference', t);
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.colorScheme = t;
  }, theme);
  for (const r of routes) {
    await page.goto(BASE + r, { waitUntil: 'networkidle' });
    await page.waitForTimeout(200);
    await check(`${r} [${theme}]`);
  }
}

// mobile viewport sweep (drawer closed)
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mp = await mctx.newPage();
await mp.goto(BASE + '/login', { waitUntil: 'networkidle' });
await mp.getByLabel(/username or email/i).fill('admin');
await mp.getByLabel(/^password$/i).fill('demo');
await mp.getByRole('button', { name: /^sign in$/i }).click();
await mp.waitForURL(/dashboard/);
for (const r of routes) {
  await mp.goto(BASE + r, { waitUntil: 'networkidle' });
  await mp.waitForTimeout(150);
  const res = await new AxeBuilder({ page: mp }).analyze();
  for (const v of res.violations) {
    total++;
    console.log(`FAIL ${r} [mobile] :: ${v.id} :: ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`);
  }
}

console.log(total === 0 ? 'AXE SWEEP: ALL CLEAN' : `AXE SWEEP: ${total} violations`);
await browser.close();
