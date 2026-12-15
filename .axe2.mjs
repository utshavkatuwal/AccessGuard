import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const BASE = 'http://localhost:5173';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
const res = await new AxeBuilder({ page }).withRules(['label-content-name-mismatch']).analyze();
console.log(JSON.stringify(res.violations, null, 2));
const info = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('button')].map(b => ({
    aria: b.getAttribute('aria-label'),
    title: b.getAttribute('title'),
    text: b.textContent,
    inner: b.innerHTML.slice(0,200),
  }));
  return btns;
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
