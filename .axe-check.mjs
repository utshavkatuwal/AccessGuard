/* eslint-disable no-undef */
// Standalone accessibility + interaction sweep for routes reachable without a
// backend: /login, /register, /terms, /cookies — both themes, desktop + mobile.
import { chromium } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const BASE = process.env.BASE || 'http://localhost:5173';
const routes = ['/login', '/register', '/terms', '/cookies'];
const themes = ['light', 'dark'];

const browser = await chromium.launch();
const failures = [];
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

const setTheme = async (theme) => {
  await page.evaluate((t) => localStorage.setItem('accessguard-theme-preference', t), theme);
  await page.reload();
};

let checks = 0;
for (const theme of themes) {
  for (const route of routes) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    await setTheme(theme);
    const { violations } = await new AxeBuilder({ page }).analyze();
    checks++;
    if (violations.length > 0) {
      failures.push(`${route} [${theme}]: ` + violations.map((v) => `${v.id} (${v.impact})`).join(', '));
      console.log(`FAIL ${route} [${theme}]`, JSON.stringify(violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html) })), null, 2));
    } else {
      console.log(`PASS ${route} [${theme}]`);
    }
  }
}

// Mobile sweep (375x812) — overflow + axe on login and register.
await page.setViewportSize({ width: 375, height: 812 });
for (const route of ['/login', '/register']) {
  await page.goto(BASE + route, { waitUntil: 'networkidle' });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  if (overflow) failures.push(`${route} [mobile]: horizontal overflow`);
  const { violations } = await new AxeBuilder({ page }).analyze();
  checks++;
  if (violations.length > 0) {
    failures.push(`${route} [mobile]: ` + violations.map((v) => `${v.id} (${v.impact})`).join(', '));
    console.log(`FAIL ${route} [mobile]`, JSON.stringify(violations.map((v) => v.id)));
  } else {
    console.log(`PASS ${route} [mobile] overflow=${overflow}`);
  }
}

// Reduced motion: no perpetually running animations after load settles.
const rmCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const rmPage = await rmCtx.newPage();
await rmPage.goto(BASE + '/login', { waitUntil: 'networkidle' });
await rmPage.waitForTimeout(600);
const running = await rmPage.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
console.log(`REDUCED-MOTION running animations: ${running}`);
if (running > 0) failures.push(`reduced-motion: ${running} animations still running`);
await rmCtx.close();

// Visible focus: tab through the login form and confirm a visible focus indicator.
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
const focusStates = [];
for (let i = 0; i < 8; i++) {
  await page.keyboard.press('Tab');
  const state = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const cs = getComputedStyle(el);
    return {
      tag: el.tagName,
      label: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30),
      outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor,
      boxShadow: cs.boxShadow.slice(0, 60),
    };
  });
  if (state) focusStates.push(state);
}
const noIndicator = focusStates.filter(
  (s) => s.outline.startsWith('none') && (s.boxShadow === 'none' || s.boxShadow === '')
);
console.log('FOCUS STATES:', JSON.stringify(focusStates, null, 2));
if (noIndicator.length > 0) failures.push(`focus: ${noIndicator.length} elements without a visible indicator`);

console.log(`\n${checks} axe checks run.`);
if (failures.length > 0) {
  console.log('FAILURES:');
  for (const f of failures) console.log(' -', f);
  process.exitCode = 1;
} else {
  console.log('ALL CLEAR');
}
await browser.close();
