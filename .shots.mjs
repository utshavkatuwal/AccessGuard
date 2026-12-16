import { chromium } from '@playwright/test';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:5174';
const OUT = process.env.OUT || '/tmp/opencode/shots';
fs.mkdirSync(OUT, { recursive: true });

const routes = [
  ['login', '/login'],
  ['register', '/register'],
  ['terms', '/terms'],
  ['cookies', '/cookies'],
  ['dashboard', '/dashboard'],
  ['projects', '/projects'],
  ['endpoints', '/endpoints'],
  ['users-roles', '/users-roles'],
  ['test-configuration', '/test-configuration'],
  ['test-runs', '/test-runs'],
  ['findings', '/findings'],
  ['reports', '/reports'],
  ['settings', '/settings'],
];

const viewports = [
  ['desktop', 1440, 900],
  ['mobile', 390, 844],
];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));

// login first
await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.getByLabel(/username or email/i).fill('admin');
await page.getByLabel(/^password$/i).fill('demo');
await page.getByRole('checkbox', { name: /terms & conditions/i }).check();
await page.screenshot({ path: `${OUT}/login-with-terms.png`, fullPage: true });
await page.getByRole('button', { name: /^sign in$/i }).click();
await page.waitForURL(/dashboard/);
// capture the first-login cookie consent prompt, then dismiss it
await page.getByRole('dialog').waitFor();
await page.screenshot({ path: `${OUT}/cookie-consent.png` });
await page.getByRole('button', { name: /accept all cookies/i }).click();
await page.getByRole('dialog').waitFor({ state: 'detached' });

for (const theme of ['light', 'dark']) {
  await page.evaluate((t) => {
    localStorage.setItem('accessguard-theme-preference', t);
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.colorScheme = t;
  }, theme);
  for (const [name, path] of routes) {
    if (name === 'login' || name === 'register') {
      // logged in -> auth layout redirects. logout state handled separately
      continue;
    }
    await page.goto(BASE + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${OUT}/${name}-${theme}.png`, fullPage: true });
  }
}

// logged out shots of login/register/legal pages
await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
for (const theme of ['light', 'dark']) {
  await page.evaluate((t) => {
    localStorage.setItem('accessguard-theme-preference', t);
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.colorScheme = t;
  }, theme);
  for (const name of ['login', 'register', 'terms', 'cookies']) {
    await page.goto(BASE + '/' + name, { waitUntil: 'networkidle' });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${OUT}/${name}-${theme}.png`, fullPage: true });
  }
}

// mobile
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mp = await mctx.newPage();
await mp.goto(BASE + '/login', { waitUntil: 'networkidle' });
await mp.getByLabel(/username or email/i).fill('admin');
await mp.getByLabel(/^password$/i).fill('demo');
await mp.getByRole('checkbox', { name: /terms & conditions/i }).check();
await mp.getByRole('button', { name: /^sign in$/i }).click();
await mp.waitForURL(/dashboard/);
await mp.getByRole('dialog').waitFor();
await mp.screenshot({ path: `${OUT}/m-cookie-consent.png` });
await mp.getByRole('button', { name: /accept all cookies/i }).click();
await mp.getByRole('dialog').waitFor({ state: 'detached' });
for (const [name, path] of routes.slice(4)) {
  await mp.goto(BASE + path, { waitUntil: 'networkidle' });
  await mp.waitForTimeout(200);
  await mp.screenshot({ path: `${OUT}/m-${name}.png`, fullPage: true });
}
await mp.goto(BASE + '/login');
await mp.evaluate(() => { sessionStorage.clear(); localStorage.clear(); });
await mp.goto(BASE + '/login', { waitUntil: 'networkidle' });
await mp.waitForTimeout(250);
await mp.screenshot({ path: `${OUT}/m-login.png`, fullPage: true });

console.log('ERRORS:', JSON.stringify(errors, null, 2));
await browser.close();
