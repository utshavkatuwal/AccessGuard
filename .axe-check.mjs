import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE = 'http://localhost:5173';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

for (const path of ['/login', '/register']) {
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  const res = await new AxeBuilder({ page }).analyze();
  console.log(path, JSON.stringify(res.violations.map(v => ({
    id: v.id, impact: v.impact, help: v.help,
    nodes: v.nodes.map(n => n.target.join(' ') + ' ||| ' + (n.failureSummary || '').replace(/\n/g, ' ') + ' ||| ' + n.html.slice(0, 160)),
  })), null, 2));
}
await browser.close();
