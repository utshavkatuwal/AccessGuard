/* eslint-disable no-undef */
import { chromium } from '@playwright/test';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:5173';
const OUT = process.env.OUT || '/tmp/opencode/shots';
fs.mkdirSync(OUT, { recursive: true });

// Reachable routes: the app shell sits behind the login wall until the Phase 2
// backend exists, so only the auth screens and public legal pages render.
const routes = [
  ['login', '/login'],
  ['register', '/register'],
  ['terms', '/terms'],
  ['cookies', '/cookies'],
];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));

const setTheme = async (p, theme) => {
  await p.evaluate((t) => {
    localStorage.setItem('accessguard-theme-preference', t);
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.colorScheme = t;
  }, theme);
};

// Desktop shots, both themes
for (const theme of ['light', 'dark']) {
  for (const [name, path] of routes) {
    await page.goto(BASE + path, { waitUntil: 'networkidle' });
    await setTheme(page, theme);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${OUT}/${name}-${theme}.png`, fullPage: true });
  }
}

// Redirect check: app routes all land on the login wall
await setTheme(page, 'dark');
const redirects = [];
for (const path of ['/dashboard', '/projects', '/endpoints', '/users-roles', '/test-configuration', '/test-runs', '/findings', '/reports', '/settings']) {
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  redirects.push(`${path} -> ${new URL(page.url()).pathname}`);
}
fs.writeFileSync(`${OUT}/redirects.txt`, redirects.join('\n') + '\n');

// Mobile shots
const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mp = await mctx.newPage();
for (const [name, path] of routes) {
  await mp.goto(BASE + path, { waitUntil: 'networkidle' });
  await setTheme(mp, 'dark');
  await mp.reload({ waitUntil: 'networkidle' });
  await mp.waitForTimeout(200);
  await mp.screenshot({ path: `${OUT}/m-${name}.png`, fullPage: true });
}

console.log('REDIRECTS:', redirects.join(' | '));
console.log('ERRORS:', JSON.stringify(errors, null, 2));
await browser.close();
