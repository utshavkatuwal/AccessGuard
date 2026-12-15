import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE = process.env.BASE || 'http://localhost:5173';
const browser = await chromium.launch();

for (const vp of [{ w: 1440, h: 900, n: 'desktop' }, { w: 390, h: 844, n: 'mobile' }]) {
  const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });

  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => {
      localStorage.setItem('accessguard-theme-preference', t);
      document.documentElement.setAttribute('data-theme', t);
      document.documentElement.style.colorScheme = t;
    }, theme);
    await page.reload({ waitUntil: 'networkidle' });

    const res = await new AxeBuilder({ page }).analyze();
    if (res.violations.length) {
      console.log(`--- ${vp.n}/${theme} VIOLATIONS ---`);
      for (const v of res.violations) {
        console.log('id:', v.id, '| impact:', v.impact, '| help:', v.help);
        for (const node of v.nodes) {
          console.log('  target:', JSON.stringify(node.target));
          console.log('  html:', node.html.slice(0, 300));
          console.log('  summary:', node.failureSummary);
        }
      }
    } else {
      console.log(`--- ${vp.n}/${theme}: clean ---`);
    }
  }
  await ctx.close();
}
await browser.close();
