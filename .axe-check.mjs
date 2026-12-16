import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE = 'http://localhost:5173';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

for (const path of ['/login', '/register']) {
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  const res = await new AxeBuilder({ page }).analyze();
  for (const v of res.violations) {
    if (v.id !== 'label-content-name-mismatch') continue;
    console.log(path, v.id, JSON.stringify(v.nodes, null, 2));
  }
  const btns = page.locator('button[aria-label^="Switch theme"]');
  const n = await btns.count();
  for (let i = 0; i < n; i++) {
    const b = btns.nth(i);
    console.log(path, `btn#${i}`, 'TEXT:', JSON.stringify(await b.innerText()), '| HTML:', (await b.innerHTML()).slice(0, 400), '| visible:', await b.isVisible());
  }
}
await browser.close();
