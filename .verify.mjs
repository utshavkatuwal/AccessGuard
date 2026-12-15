import { chromium } from '@playwright/test';

const BASE = process.env.BASE || 'http://localhost:5173';
const routes = ['/dashboard','/projects','/endpoints','/users-roles','/test-configuration','/test-runs','/findings','/reports','/settings'];

const browser = await chromium.launch();

// --- overflow checks at several widths, both themes ---
for (const [w, h, label] of [[1920,1080,'xl'],[1440,900,'desktop'],[1024,768,'tablet-l'],[820,1180,'tablet'],[390,844,'mobile'],[360,740,'small']]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.getByLabel(/username or email/i).fill('admin');
  await page.getByLabel(/^password$/i).fill('demo');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL(/dashboard/);

  for (const theme of ['light','dark']) {
    await page.evaluate((t) => {
      localStorage.setItem('accessguard-theme-preference', t);
      document.documentElement.setAttribute('data-theme', t);
      document.documentElement.style.colorScheme = t;
    }, theme);
    for (const r of routes) {
      await page.goto(BASE + r, { waitUntil: 'networkidle' });
      const res = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
        body: document.body.scrollWidth,
      }));
      if (res.sw > res.cw + 1) {
        console.log(`OVERFLOW ${label}/${theme} ${r}: scrollWidth=${res.sw} clientWidth=${res.cw}`);
      }
    }
  }
  await ctx.close();
}
console.log('overflow scan done');

// --- header detail at mobile ---
const m = await browser.newContext({ viewport: { width: 390, height: 844 } });
const mp = await m.newPage();
await mp.goto(BASE + '/login', { waitUntil: 'networkidle' });
await mp.getByLabel(/username or email/i).fill('admin');
await mp.getByLabel(/^password$/i).fill('demo');
await mp.getByRole('button', { name: /^sign in$/i }).click();
await mp.waitForURL(/dashboard/);
await mp.screenshot({ path: '/tmp/opencode/shots2/z-mobile-header.png', clip: { x: 0, y: 0, width: 390, height: 60 } });

// open mobile nav
await mp.getByRole('button', { name: /open navigation menu/i }).click();
await mp.waitForTimeout(300);
await mp.screenshot({ path: '/tmp/opencode/shots2/z-mobile-nav.png' });
const dialog = mp.getByRole('dialog', { name: /mobile navigation/i });
console.log('mobile dialog visible:', await dialog.isVisible());
await mp.keyboard.press('Escape');
await mp.waitForTimeout(300);
console.log('dialog after esc:', await dialog.count());

// --- keyboard focus ring on login ---
const l = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const lp = await l.newPage();
await lp.goto(BASE + '/login', { waitUntil: 'networkidle' });
await lp.keyboard.press('Tab');
await lp.keyboard.press('Tab');
await lp.screenshot({ path: '/tmp/opencode/shots2/z-focus.png' });

await browser.close();
console.log('done');
