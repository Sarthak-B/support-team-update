// Takes pictures of every screen at several sizes: node tests/ui/shots.mjs [dark|light] [size…]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { newDataKey } from '../../core/crypto.mjs';
import { FakeGitHub } from './github.mjs';
import { CODE, fill } from './sample.mjs';

const out = path.resolve(import.meta.dirname, '../out'); fs.mkdirSync(out, { recursive: true });
const look = process.argv[2] || 'dark'; const only = process.argv.slice(3);
const SIZES = { phone: [390, 844], small: [360, 640], tablet: [820, 1180], laptop: [1280, 800], desktop: [1600, 1000], wide: [2200, 1200] };
const gh = new FakeGitHub(); await fill(gh, { dataKey: newDataKey() });
const at = (b, re) => +(b.messages.at(-1).content.match(new RegExp(`^\\[(\\d+)\\].*${re}`, 'm')) || [])[1] || 1;
const wantsIt = (b) => /ai tool/i.test(b.messages.at(-1).content.split("Customer's message")[1]);
const groq = async (b) => (wantsIt(b) ? { found: 'partly', reply: [{ t: 'Yeh raha AI tool ka link: https://sb.flexifunnels.com/sample-ad-writer', s: [at(b, 'sample-ad-writer')] }], know: ['Nobody wrote a name next to this link in the chat. Open it and check that it’s the tool they mean.'], ask: '', links: [at(b, 'sample-ad-writer'), at(b, 'reels-helper'), at(b, 'sample-templates')], look: '' } : { found: 'yes', reply: [{ t: 'Haan ji, jo log live attend kiye the unko Studio ka access 6 mahine ke liye free mil raha hai.', s: [at(b, 'Everyone who attended live')] }, { t: 'Bas storage alag se lena hoga.', s: [at(b, 'Everyone who attended live')] }, { t: 'Access form Monday raat 11 baje tak open hai: https://sb.flexifunnels.com/sample-studio-access', s: [at(b, 'Monday 11 PM')] }], know: ['The free access was only said live. It isn’t on the page.', 'Check that they attended live. Replay viewers aren’t confirmed yet.'], ask: '', look: '' });
const proxy = process.env.HTTPS_PROXY; const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'], ...(proxy ? { proxy: { server: proxy } } : {}) });
const html = fs.readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8');
for (const [name, [width, height]] of Object.entries(SIZES)) {
  if (only.length && !only.includes(name)) continue;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: name === 'phone' || name === 'small' ? 2 : 1, hasTouch: width < 900 }); await gh.attach(ctx, { groq });
  await ctx.route('https://desk.test/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = async (n, full = true) => { await page.waitForTimeout(250); const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (wide > 1) console.log(`  ! ${name}/${n} is ${wide}px too wide`); await page.screenshot({ path: path.join(out, `${look}-${name}-${n}.png`), fullPage: full }); };
  await page.goto('https://desk.test/'); await page.evaluate((t) => localStorage.setItem('supportdesk.theme', JSON.stringify(t)), look); await page.reload();
  await page.waitForSelector('[name=code]'); await page.evaluate(() => document.fonts.ready); await shot('signin');
  await page.fill('[name=name]', 'Priya'); await page.fill('[name=code]', CODE.toLowerCase()); await page.click('button.go'); await page.waitForSelector('#msg'); await page.waitForSelector('.now'); await shot('ask-empty');
  await page.fill('#msg', 'Sir ne bola tha Studio 6 mahine free milega, mujhe kaise milega? maine live attend kiya tha'); await page.waitForTimeout(450); await page.click('.their button.go'); await page.waitForSelector('.reply'); await page.waitForTimeout(700); await shot('ask-reply');
  await page.fill('#msg', 'can you give me the AI tool link given in launch lab? it was in the zoom chat'); await page.click('.their button.go'); await page.waitForSelector('.links'); await page.waitForTimeout(700); await shot('ask-link'); await page.click('[data-do=all-links]'); await shot('all-links', false); await page.keyboard.press('Escape');
  for (const v of ['calendar', 'campaigns', 'questions', 'updates', 'past', 'guide']) { await page.evaluate((x) => { location.hash = `#/${x}`; dispatchEvent(new PopStateEvent('popstate')); }, v); await shot(v); }
  await page.evaluate(() => { location.hash = '#/campaigns/ways'; dispatchEvent(new PopStateEvent('popstate')); }); await shot('campaign');
  await page.evaluate(() => { location.hash = '#/calendar'; dispatchEvent(new PopStateEvent('popstate')); }); await page.locator('[data-do=session][data-id=s1]:visible').first().click(); await shot('session', false); await page.click('[data-part=chat]'); await page.click('.sheet details.q summary'); await shot('session-chat', false); await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/campaigns'; dispatchEvent(new PopStateEvent('popstate')); }); await page.click('[data-do=new-campaign]'); await shot('new-campaign', false); await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/admin'; dispatchEvent(new PopStateEvent('popstate')); }); await page.fill('[name=code]', 'admin-2027'); await page.click('.form .go'); await page.waitForSelector('text=Connections'); await shot('admin');
  console.log(name, errors.length ? errors : 'no errors'); await ctx.close();
}
await browser.close();
