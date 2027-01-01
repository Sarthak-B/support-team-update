// Pictures of the first visit: setup steps and empty screens. node tests/ui/first.mjs [dark|light]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { FakeGitHub } from './github.mjs';
const out = path.resolve(import.meta.dirname, '../out'); fs.mkdirSync(out, { recursive: true }); const look = process.argv[2] || 'dark';
const html = fs.readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8');
const proxy = process.env.HTTPS_PROXY; const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'], ...(proxy ? { proxy: { server: proxy } } : {}) });
for (const [name, width, height] of [['phone', 390, 844], ['desktop', 1440, 900]]) {
  const gh = new FakeGitHub(); gh.pretend = () => true;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: name === 'phone' ? 2 : 1 }); await gh.attach(ctx, { groq: async () => ({}) });
  await ctx.route('https://desk.test/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('ERROR', e.message)); const shot = async (n) => { await p.waitForTimeout(300); await p.screenshot({ path: path.join(out, `${look}-${name}-first-${n}.png`), fullPage: true }); };
  await p.goto('https://desk.test/'); await p.evaluate((t) => localStorage.setItem('supportdesk.theme', JSON.stringify(t)), look); await p.reload(); await p.waitForSelector('.steps'); await p.evaluate(() => document.fonts.ready); await shot('1');
  await p.fill('[name=pat]', 'github_pat_testtesttesttesttest'); await p.click('[data-do=check-pat]'); await p.waitForSelector('[name=team]'); await p.fill('[name=name]', 'Arman'); await p.fill('[name=admin]', 'my-admin-code'); await shot('2');
  await p.click('.step [data-n="3"].btn'); await shot('3'); await p.click('[data-do=check-ai]'); await p.waitForSelector('[name=zid]'); await shot('4');
  await p.click('form.steps > .btn.go'); await p.waitForSelector('#msg'); await p.waitForTimeout(900); await shot('ask');
  for (const v of ['calendar', 'campaigns', 'questions', 'updates', 'past']) { await p.evaluate((x) => { location.hash = `#/${x}`; dispatchEvent(new PopStateEvent('popstate')); }, v); await shot(v); }
  await ctx.close();
}
await browser.close();
