import { chromium } from '@playwright/test';

const BASE = process.env.BASE || 'http://localhost:5173';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
await page.getByLabel(/username or email/i).fill('admin');
await page.getByLabel(/^password$/i).fill('demo');
await page.getByRole('button', { name: /^sign in$/i }).click();
await page.waitForURL(/dashboard/);
await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });

const names = await page.getByRole('button').evaluateAll((els) =>
  els.map((e) => e.getAttribute('aria-label') || e.textContent?.trim())
);
console.log('BUTTON NAMES:', JSON.stringify(names, null, 1));

for (const re of ['/^dark/i', '/^light/i']) {
  const rx = eval(re);
  const count = await page.getByRole('button', { name: rx }).count();
  console.log(re, '-> count', count);
}
await browser.close();
