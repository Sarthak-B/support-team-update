// The whole desk, used the way people use it: a real browser, a pretend GitHub, and the real agent behind it.
// Run: npm run test:ui
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { unlockWithPasscode, importDataKey, unseal } from '../../core/crypto.mjs';
import { label } from '../../core/records.mjs';
import { FakeGitHub } from './github.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'); 
// FlexiFunnels drops comments and joins the code into one line when it publishes
const EMBED = fs.readFileSync(path.join(ROOT, 'embed.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/= (['"])/g, '=$1');
const PAT = 'github_pat_testtesttesttesttest'; const CLAUDE = `sk-ant-oat01-${'x'.repeat(40)}`; const CODE = 'Mango Tree 2027 Delhi'; const ADMIN = 'only-arman-9';
const EVENT = `<!doctype html><title>Sample Workshop</title><h1>Sample Workshop with Sir</h1><p>Live on <b>9th January</b> at 7:30 PM IST</p><div>Workshop pass price ₹499<br>Includes the replay for 7 days</div><p>Free bonus checklist for everyone who registers</p><a href="#form">Reserve my seat</a>`;
const VTT = 'WEBVTT\n\n1\n00:00:05.000 --> 00:00:09.000\nSaurabh Bhatnagar: Welcome to the workshop everyone\n\n2\n00:40:00.000 --> 00:40:09.000\nSaurabh Bhatnagar: Jo aaj live attend kar rahe hain unko Studio 6 months free milega.\n\n3\n00:40:20.000 --> 00:40:29.000\nSaurabh Bhatnagar: Storage ka paisa aapko khud dena hoga.\n';
const CHAT = '00:39:00\tSaurabh Bhatnagar:\tStudio access form https://sb.flexifunnels.com/studio-form\n00:41:00\tRavi 9876543210:\trecording kab milegi?\n00:41:30\tRavi 9876543210:\tai tool ka link dijiye\n00:42:00\tSaurabh Bhatnagar:\thttps://sb.flexifunnels.com/magic-maker\n00:43:00\tRavi 9876543210:\tAI tool for reels https://tools.example.com/reels\n';

let limit = false;
const groq = async (b) => {
  if (limit) return { status: 429, body: JSON.stringify({ error: { message: 'Rate limit reached. Please try again in 12m0s.' } }) };
  const user = b.messages.at(-1).content; const notes = [...user.matchAll(/^\[(\d+)\] \(([^)]+)\) (.+)$/gm)].map((m) => ({ n: +m[1], from: m[2], t: m[3] }));
  const q = user.match(/Customer's message\n"""\n([\s\S]*?)\n"""/)[1]; const at = (re) => notes.find((n) => re.test(n.t))?.n;
  if (/ai tool/i.test(q)) {
    const right = user.match(/the right link is (\S+)\. Give/)?.[1]; if (right) return { found: 'yes', reply: [{ t: `Yeh raha AI tool: ${right}`, s: [at(/magic-maker/)] }], know: [], ask: '', links: [], look: '' };
    return { found: 'no', reply: [], know: [`Note ${at(/magic-maker/)} provides a link but it’s unclear if that’s the tool`], ask: 'Which AI tool is it?', links: [at(/magic-maker/)], look: 'maker software' }; // the way a careful AI leaves support with nothing
  }
  if (/certificate/i.test(q)) { const n = at(/certificate/i); return n ? { found: 'yes', reply: [{ t: 'Certificate sirf paid program mein milta hai.', s: [n] }], know: [], ask: '', look: '' } : { found: 'no', reply: [{ t: 'Hamari team yeh confirm karke aapko batayegi.', s: [] }], know: [], ask: 'Do attendees get a certificate?', look: 'certificate' }; }
  if (/studio/i.test(q)) return { found: 'yes', reply: [{ t: 'Haan ji, live attend karne walon ko Studio 6 mahine free milega.', s: [at(/6 months free/)] }, { t: 'Form yahan hai: https://sb.flexifunnels.com/studio-form', s: [at(/studio-form/)] }, { t: 'Yahan bhi dekhiye: https://evil.example/x', s: [1] }, { t: 'Saath mein 77 templates bhi.', s: [1] }], know: ['Said live only.'], ask: '', look: '' };
  return { found: 'partly', reply: [{ t: 'Workshop pass ₹499 ka hai.', s: [at(/999/) || at(/499/) || 1] }], know: [], ask: '', look: '' };
};

test('the desk from first setup to everyday use', { timeout: 600000 }, async (t) => {
  const web = await new Promise((ok) => { const s = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(EVENT); }).listen(0, '127.0.0.1', () => ok(s)); });
  const ai = await new Promise((ok) => { const s = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => r.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: {} }))); }).listen(0, '127.0.0.1', () => ok(s)); });
  const gh = new FakeGitHub({ agentEnv: { DESK_TEST: 'local', CLAUDE_BIN: path.join(ROOT, 'tests/fakes/claude'), HTTPS_PROXY: '', GROQ_URL: `http://127.0.0.1:${ai.address().port}/v1/chat/completions`, CHROME_PATH: process.env.CHROME_PATH || '' } });
  gh.pretend = (i) => i.kind === 'page' && gh.runs.length === 1; // the first reading of the real policy pages
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); web.close(); ai.close(); });
  const errors = [];
  const person = async (size = { width: 1360, height: 900 }) => {
    const ctx = await browser.newContext({ viewport: size, permissions: ['clipboard-read', 'clipboard-write'] }); await gh.attach(ctx, { groq });
    await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await ctx.route('https://desk.test/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: HTML }));
    await ctx.route('https://sb.flexifunnels.test/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>My page</title><body><div style="overflow:hidden;height:40px;transform:scale(.9)">${EMBED}</div></body>` }));
    const page = await ctx.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', (e) => errors.push(e.message)); return page;
  };
  const records = async (col) => { const key = await importDataKey(gh.secrets.SUPPORT_DATA_KEY); const out = {}; for (const f of gh.ls().filter((x) => x.path.startsWith(`r/${col}/`))) { const id = f.path.split('/')[2].slice(0, -5); out[id] = await unseal(key, label(col, id), JSON.parse(gh.git(['cat-file', 'blob', f.sha]))); } return out; };
  const until = async (fn, ms = 60000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e; } await new Promise((r) => setTimeout(r, 400)); } throw new Error(`waited too long: ${fn} ${last instanceof Error ? last.message : ''}`); };
  const nav = (p, v) => p.click(`.nav [data-view=${v}]`);
  const isha = await person();

  await t.test('first setup', async () => {
    await isha.goto('https://desk.test/'); await isha.waitForSelector('text=Set up the desk');
    assert.ok(await isha.locator('.steps + *, form .btn.go').last().isDisabled(), 'can’t open before the needed steps');
    await isha.fill('[name=pat]', 'hello'); await isha.click('[data-do=check-pat]'); await isha.waitForSelector('text=doesn’t look like a GitHub key');
    await isha.fill('[name=pat]', 'github_pat_wrongwrongwrongwrongwrong'); await isha.click('[data-do=check-pat]'); await isha.waitForSelector('text=GitHub didn’t accept this key');
    gh.readOnly = true; await isha.fill('[name=pat]', PAT); await isha.click('[data-do=check-pat]'); await isha.waitForSelector('text=This key is missing: Contents: Read and write'); gh.readOnly = false;
    await isha.click('[data-do=check-pat]'); await isha.waitForSelector('[name=team]');
    await isha.fill('[name=name]', 'Isha'); await isha.fill('[name=team]', CODE); await isha.fill('[name=admin]', ADMIN); await isha.click('.step [data-n="3"].btn');
    await isha.fill('[name=groq]', 'gsk_test'); await isha.fill('[name=claude]', 'nope'); await isha.click('[data-do=check-ai]'); await isha.waitForSelector('text=doesn’t look like a Claude login');
    await isha.fill('[name=claude]', CLAUDE); await isha.click('[data-do=check-ai]'); await isha.waitForSelector('[name=zid]');
    await isha.click('form.steps > .btn.go'); await isha.waitForSelector('text=What did the customer ask?');
    assert.equal(gh.secrets.GROQ_API_KEY, 'gsk_test'); assert.equal(gh.secrets.CLAUDE_CODE_OAUTH_TOKEN, CLAUDE); assert.ok(gh.secrets.SUPPORT_DATA_KEY.length > 40);
    const access = gh.git(['show', 'data:access.json']);
    for (const s of [PAT, 'gsk_test', gh.secrets.SUPPORT_DATA_KEY, CLAUDE, 'Mango']) assert.ok(!access.includes(s), 'the access file holds nothing readable');
    const b = await unlockWithPasscode('mango-tree2027DELHI', JSON.parse(access)); assert.equal(b.pat, PAT); assert.equal(b.claude, true); assert.equal(b.groq, 'gsk_test');
    await until(async () => Object.keys(await records('page')).length === 3);
    const stored = await isha.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    assert.ok(!stored.includes(PAT) && !stored.includes('gsk_test'), 'the browser doesn’t keep keys readable');
  });

  await t.test('a page link becomes a campaign, a calendar entry and a question', async () => {
    await nav(isha, 'campaigns'); await isha.click('.empty [data-do=new-campaign]');
    await isha.fill('[name=urls]', `http://127.0.0.1:${web.address().port}/sample-workshop`); await isha.click('.sheet .btn.go');
    await isha.waitForSelector('.run'); await isha.waitForSelector('h1:has-text("Sample Workshop")', { timeout: 90000 }); await isha.waitForSelector('text=Workshop pass', { timeout: 30000 });
    await isha.click('[data-do=page]'); await isha.waitForSelector('text=The whole page, word for word'); assert.match(await isha.innerText('.sheet'), /Includes the replay for 7 days/); await isha.keyboard.press('Escape');
    assert.equal(await isha.locator('.sheet').count(), 0);
    await nav(isha, 'calendar'); await isha.waitForSelector('.ev:has-text("7:30 PM")');
    await nav(isha, 'questions'); await isha.waitForSelector('text=also get Studio for free'); assert.match(await isha.innerText('.nav [data-view=questions]'), /1/);
  });

  await t.test('captions and chat added by hand', async () => {
    await nav(isha, 'calendar'); await isha.click('.ses [data-do=session]'); await isha.click('.sheet footer [data-do=edit-session]');
    const y = new Date(Date.now() - 86400000 + 5.5 * 3600000).toISOString().slice(0, 10);
    await isha.fill('[name=date]', y); await isha.fill('[name=replay_url]', 'https://sb.flexifunnels.com/replay-1'); await isha.click('.sheet .btn.go'); await isha.waitForSelector('text=Replay link');
    await isha.click('.agenda .ses [data-do=session]');
    await isha.setInputFiles('.sheet input[type=file]', [{ name: 'GMT2027_Recording.transcript.vtt', mimeType: 'text/vtt', buffer: Buffer.from(VTT) }, { name: 'GMT2027_Recordingnewchat.txt', mimeType: 'text/plain', buffer: Buffer.from(CHAT) }]);
    await isha.waitForSelector('.sheet .src:has-text("6 months free")', { timeout: 90000 });
    await isha.click('[data-part=chat]'); assert.match(await isha.innerText('.sheet'), /Studio access form[\s\S]*studio-form[\s\S]*magic-maker[\s\S]*1 link from names the desk doesn’t know/); assert.ok(!/Ravi|98765/.test(await isha.innerText('.sheet')), 'no attendee names or numbers');
    await isha.click('[data-part=words]'); await isha.fill('#find', 'storage'); await isha.waitForSelector('text=1 passage'); await isha.keyboard.press('Escape');
    await nav(isha, 'campaigns'); await isha.click('.camp'); await isha.waitForSelector('text=Said live, not on the page'); await isha.waitForSelector('.only-live li:has-text("6 months free")');
    await isha.click('.only-live [data-do=words]'); await isha.waitForSelector('.sheet .src:has-text("6 months free")'); await isha.keyboard.press('Escape');
    const kept = Object.values(await records('session')).find((s) => s.replay_url === 'https://sb.flexifunnels.com/replay-1'); assert.equal(kept?.start.slice(0, 10), y, 'the date and replay link set by hand stay, although the page says another day');
  });

  await t.test('asking, checking, copying and correcting', async () => {
    await nav(isha, 'ask'); await isha.fill('#msg', 'sir ne bola studio free milega, kaise milega? mera number 9876543210'); await isha.keyboard.press('Control+Enter'); await isha.waitForSelector('.reply');
    const sent = gh.asked.at(-1).messages.at(-1).content; assert.ok(!sent.includes('9876543210'), 'phone numbers never reach the AI'); assert.match(sent, /studio-form/, 'the link from the chat is in the notes');
    const text = await isha.innerText('.reply'); assert.match(text, /6 mahine free/); assert.match(text, /studio-form/); assert.ok(!/evil/.test(text), 'a link that isn’t in the notes never shows');
    assert.ok(await isha.locator('.reply .s.odd:has-text("77")').count(), 'a number that isn’t in the notes is marked'); assert.match(await isha.innerText('.ours'), /Check the marked number/);
    await isha.click('.reply .s.o-live >> nth=0'); await isha.waitForSelector('text=The exact words behind this line');
    await isha.click('[data-do=copy-reply]'); assert.match(await isha.evaluate(() => navigator.clipboard.readText()), /^Haan ji, live attend/);
    await isha.click('[data-do=copy-email]'); assert.match(await isha.evaluate(() => navigator.clipboard.readText()), /Namaste,[\s\S]*Dhanyavaad,\nFlexiFunnels Support$/);
    await isha.click('[data-do=not-right]'); await isha.fill('#fix [name=q]', 'studio kitne mahine free hai'); await isha.fill('#fix [name=a]', 'Studio 6 mahine free hai, storage alag se lene hote hain.'); await isha.click('.sheet .btn.go');
    await until(async () => Object.values(await records('answer')).some((a) => /storage alag/.test(a.a) && a.by === 'Isha'));
    await isha.click('[data-do=clear-ask]'); await isha.locator('#msg').pressSequentially('studio kitne mahine free hai?'); await isha.waitForSelector('.near button:has-text("storage alag")'); await isha.click('.near button'); await isha.waitForSelector('.ours :text("Already answered")');
  });

  await t.test('a link that was in the Zoom chat is given, also when the AI isn’t sure which one', async () => {
    await nav(isha, 'ask'); const had = gh.asked.length; await isha.fill('#msg', 'can you give me THE AI tool link given in the workshop\nit was in the zoom webinar chat'); await isha.click('.their .btn.go'); await isha.waitForSelector('.links li');
    assert.match(gh.asked[had].messages.at(-1).content, /\(link, posted in the chat of “[^”]+” on \d+ \w+ at 42:00\) [^\n]*https:\/\/sb\.flexifunnels\.com\/magic-maker \([^\n]*people had just asked: “ai tool ka link dijiye”/); assert.match(gh.asked[had].messages[0].content, /Only leave the link out when none could be it/);
    const text = await isha.innerText('.ours'); assert.match(text, /It could be one of these links/); assert.match(text, /We’re checking this with our team and will reply to you here\./, 'there is always something to send'); assert.match(text, /Links it could be/); assert.ok(!/\bnote \d/i.test(text), 'no note numbers'); assert.match(text, /“[^”]+” of \d+ \w+ provides a link/);
    const rows = await isha.locator('.ours .links li').allInnerTexts(); assert.match(rows[0], /magic-maker/); const reels = rows.findIndex((r) => /tools\.example\.com/.test(r)); assert.ok(reels > 0 && /The desk doesn’t know who posted it/.test(rows[reels])); assert.ok(!/know who posted/.test(rows[0]));
    await isha.click('.ours .links li >> nth=0 >> text=Use this one'); await isha.waitForSelector('text=You chose this link'); assert.equal(await isha.innerText('.reply'), 'Here’s the link: https://sb.flexifunnels.com/magic-maker'); assert.equal(await isha.locator('.askup').count(), 0);
    await isha.click('[data-do=copy-reply]'); assert.equal(await isha.evaluate(() => navigator.clipboard.readText()), 'Here’s the link: https://sb.flexifunnels.com/magic-maker');
    await isha.click('[data-do=say][data-lang=hinglish]'); await isha.waitForSelector('.reply:has-text("Yeh raha AI tool")'); assert.match(await isha.innerText('.reply'), /magic-maker/, 'another language keeps the chosen link');
    // next time it is answered at once
    await isha.click('[data-do=worked]'); await isha.click('[data-do=keep-answer]'); await isha.waitForSelector('text=Saved as a ready answer'); await isha.click('[data-do=clear-ask]'); await isha.locator('#msg').pressSequentially('AI tool link in the workshop zoom chat?'); await isha.waitForSelector('.near button:has-text("magic-maker")');
    // every link in one list, and a word finds it
    await isha.fill('#msg', 'AI tool link please'); await isha.click('.their .btn.go'); await isha.waitForSelector('[data-do=all-links]'); await isha.click('[data-do=all-links]'); await isha.waitForSelector('.sheet .links li'); const every = await isha.locator('.sheet .links li').count(); assert.ok(every >= 4, `${every} links`);
    await isha.fill('#find-link', 'studio acc'); await isha.waitForFunction(() => document.querySelectorAll('.sheet .links li').length === 1); assert.match(await isha.innerText('.sheet .links'), /studio-form/); await isha.keyboard.press('Escape'); await isha.click('[data-do=clear-ask]');
  });

  const priya = await person({ width: 390, height: 844 });
  await t.test('support on a phone asks a senior, and the answer reaches everyone', async () => {
    await priya.goto('https://sb.flexifunnels.test/support-desk'); const f = priya.frameLocator('#support-desk-root iframe');
    await f.locator('[name=code]').waitFor(); assert.equal(await priya.title(), 'Support Desk | FlexiFunnels');
    await f.locator('[name=name]').fill('Priya'); await f.locator('[name=code]').fill('wrong passcode here'); await f.locator('.gate .btn.go').click(); await f.locator('.no').waitFor();
    await f.locator('[name=code]').fill('mango tree 2027 delhi'); await f.locator('.gate .btn.go').click(); await f.locator('#msg').waitFor();
    await f.locator('#msg').fill('certificate milega kya sir'); await f.locator('.their .btn.go').click(); await f.locator('.askup').waitFor();
    await priya.waitForTimeout(700); assert.ok((await f.locator('.ours').boundingBox()).y < 400, 'the phone scrolls to the reply');
    await f.locator('.askup [data-do=ask-senior]').click(); assert.match(await f.locator('#up [name=q]').inputValue(), /certificate/); await f.locator('.sheet .btn.go').click();
    await until(async () => Object.values(await records('question')).some((q) => q.by === 'Priya' && q.status === 'open'));
    await f.locator('.tabs [data-view=calendar]').click(); await priya.waitForURL(/#\/calendar/); await priya.goBack(); await f.locator('#msg').waitFor();
    await isha.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await nav(isha, 'questions'); const row = isha.locator('.qa:has-text("certificate")'); await row.waitFor({ timeout: 40000 });
    gh.clashes = 2; // someone else saves at the same moment, twice
    await row.locator('[data-do=answer-question]').click(); await isha.fill('#ans [name=a]', 'Certificates are only given in paid programs.'); await isha.click('.sheet .btn.go');
    await until(async () => Object.values(await records('question')).some((q) => q.by === 'Priya' && q.status === 'answered' && q.answered_by === 'Isha'));
    await until(async () => { await f.locator('#msg').fill('certificate milega kya sir'); await f.locator('.their .btn.go').click(); await priya.waitForTimeout(900); return /paid program/.test(await f.locator('.ours').innerText()); }, 60000);
    assert.ok(await f.locator('.reply .o-senior').count(), 'marked as confirmed by the team');
  });

  await t.test('updates from marketing are used at once', async () => {
    await nav(isha, 'updates'); await isha.fill('#up-text', 'The workshop pass is ₹499 till Sunday, then ₹999.'); await isha.click('.composer .btn.go'); await isha.waitForSelector('.feed li:has-text("then ₹999")');
    await until(async () => Object.values(await records('update')).some((u) => u.kind === 'team' && /999/.test(u.text)));
    await nav(isha, 'ask'); await isha.fill('#msg', 'workshop pass kitne ka hai'); await isha.click('.their .btn.go'); await until(() => /999/.test(gh.asked.at(-1).messages.at(-1).content)); assert.match(gh.asked.at(-1).messages.at(-1).content, /confirmed by Isha.*₹999/);
    // the screen says that the AI has it, and counts the replies that used it
    await nav(isha, 'updates'); await isha.waitForSelector('.feed li:has-text("then ₹999") .use:has-text("in 1 reply so far")'); assert.match(await isha.innerText('.feed li:has-text("Went through")'), /: 2 things support should know and 2 links from the chat\.[\s\S]*6 months free[\s\S]*The AI uses this, in 3 replies so far/);
    assert.match(await isha.innerText('.stock'), /2 points from 1 session/);
  });
  await t.test('news reaches the AI from every device, even when the question doesn’t mention it', async () => {
    const f = priya.frameLocator('#support-desk-root iframe'); await f.locator('.tabs [data-view=ask]').click(); await f.locator('#msg').waitFor();
    await isha.fill('#up-text', 'Aaj ka session raat 9 baje hoga, 7:30 par nahi.'); await isha.click('.composer .btn.go'); await until(async () => Object.values(await records('update')).some((u) => /9 baje/.test(u.text)));
    await priya.waitForTimeout(1800); const had = gh.asked.length; await f.locator('#msg').fill('mujhe email nahi aaya'); await f.locator('.their .btn.go').click(); await until(() => gh.asked.length > had);
    assert.match(gh.asked.at(-1).messages.at(-1).content, /\(latest update, confirmed by Isha on \d+ \w+\) Aaj ka session raat 9 baje/); assert.match(gh.asked.at(-1).messages[0].content, /latest update/);
  });

  await t.test('Groq’s limit: the notes still help, and Claude can answer', async () => {
    limit = true; await nav(isha, 'ask'); await isha.fill('#msg', 'studio free hai kya live walon ko'); await isha.click('.their .btn.go'); await isha.waitForSelector('text=free limit is used up'); assert.match(await isha.innerText('.ours'), /opens again in 12 minutes/); assert.ok(await isha.locator('.ours .src').count() > 1);
    await isha.click('.ours [data-do=deep]'); await isha.waitForSelector('text=Checked by Claude', { timeout: 90000 }); assert.match(await isha.innerText('.reply'), /6 months free/); limit = false;
  });

  await t.test('past queries become patterns', async () => {
    await nav(isha, 'past'); await isha.click('.empty [data-do=add-bank]'); await isha.fill('#bank [name=text]', 'recording kab milegi?\nreplay link do 9876543210\nrecording milegi kya\nstudio free hai?'); await isha.click('.sheet .btn.go');
    await isha.waitForSelector('.theme:has-text("Wants the replay")', { timeout: 90000 }); assert.ok(!JSON.stringify(await records('bank')).includes('9876543210'));
  });

  await t.test('admin: connections, new keys, a new passcode', async () => {
    await isha.evaluate(() => document.activeElement?.blur()); await isha.keyboard.type('admin'); await isha.waitForSelector('text=Admin passcode'); await isha.fill('[name=code]', 'nope-nope'); await isha.click('.form .btn.go'); await isha.waitForSelector('text=That isn’t the admin passcode');
    await isha.fill('[name=code]', ADMIN); await isha.click('.form .btn.go'); await isha.waitForSelector('text=Connections');
    await isha.click('[data-do=check-all]'); await isha.waitForSelector('text=Checked just now', { timeout: 90000 }); assert.match(await isha.innerText('.sect'), /Claude\s*Answers/);
    gh.pretend = (i) => ['page', 'watch'].includes(i.kind); const pagesRead = gh.runs.filter((r) => r.inputs.kind === 'page').length; // the policy pages are real ones on the internet
    await isha.click('[data-key=c-groq] summary'); await isha.fill('[data-key=groq] [name=groq]', 'gsk_new'); await isha.click('form[data-key=groq] .btn.go'); await isha.fill('#askit [name=v]', CODE); await isha.click('.sheet .btn.go');
    await until(async () => (await unlockWithPasscode(CODE, JSON.parse(gh.git(['show', 'data:access.json'])))).groq === 'gsk_new'); assert.equal(gh.secrets.GROQ_API_KEY, 'gsk_new'); await until(() => gh.runs.filter((r) => r.inputs.kind === 'page').length === pagesRead + 1);
    await isha.click('[data-key=c-zoom] summary'); await isha.fill('form[data-key=zoom] [name=zid]', 'acc'); await isha.click('form[data-key=zoom] .btn.go'); await isha.waitForSelector('#toast:has-text("Zoom needs all three")');
    const had = gh.runs.length; await isha.fill('form[data-key=zoom] [name=zclient]', 'cid'); await isha.fill('form[data-key=zoom] [name=zsecret]', 'sec'); await isha.click('form[data-key=zoom] .btn.go'); await isha.fill('#askit [name=v]', CODE); await isha.click('.sheet .btn.go');
    await until(() => gh.runs.slice(had).some((r) => r.inputs.kind === 'watch')); assert.deepEqual([gh.secrets.ZOOM_ACCOUNT_ID, gh.secrets.ZOOM_CLIENT_ID, gh.secrets.ZOOM_CLIENT_SECRET], ['acc', 'cid', 'sec']); await isha.waitForTimeout(1500); assert.equal(gh.runs.slice(had).filter((r) => r.inputs.kind === 'watch').length, 1, 'one look at Zoom, not two');
    await isha.fill('form[data-do=save-zoom] [name=topics]', 'mentoring'); await isha.click('form[data-do=save-zoom] .btn'); await until(async () => (await records('setting')).main.zoom.topics === 'mentoring');
    await isha.click('[data-key=c-code] summary'); await isha.fill('form[data-do=save-code] [name=code]', 'a brand new passcode'); await isha.click('form[data-do=save-code] .btn.go');
    await until(async () => (await unlockWithPasscode('abrandnewpasscode', JSON.parse(gh.git(['show', 'data:access.json'])))).groq === 'gsk_new');
    const f = priya.frameLocator('#support-desk-root iframe'); await f.locator('.banner.bad').waitFor({ timeout: 45000 }); await f.locator('.banner [data-do=sign-out]').click(); await f.locator('[name=code]').waitFor();
    await f.locator('[name=code]').fill('mango tree 2027 delhi'); await f.locator('.gate .btn.go').click(); await f.locator('.no').waitFor(); await f.locator('[name=code]').fill('a brand new passcode'); await f.locator('.gate .btn.go').click(); await f.locator('#msg').waitFor();
  });

  await t.test('still signed in after a reload, signed out when asked', async () => {
    await isha.reload(); await isha.waitForSelector('#msg, .head h1'); await nav(isha, 'ask'); await isha.waitForSelector('#msg');
    await isha.click('[data-do=theme]'); assert.equal(await isha.evaluate(() => document.documentElement.dataset.theme), 'light');
    await isha.click('.rail [data-do=sign-out]'); await isha.waitForSelector('[name=code]'); await isha.reload(); await isha.waitForSelector('[name=code]');
  });

  await t.test('a GitHub key that ran out can be replaced in Admin', async () => {
    gh.keys = new Set(['github_pat_brandnewbrandnewbrandnew']); const tree = gh.head();
    await isha.fill('[name=name]', 'Isha'); await isha.fill('[name=code]', 'a brand new passcode'); await isha.click('.gate .btn.go'); await isha.waitForSelector('.banner.bad:has-text("no longer accepts")');
    await isha.click('.banner [data-view=admin]'); await isha.fill('[name=code]', ADMIN); await isha.click('.form .btn.go'); await isha.waitForSelector('text=This key has run out');
    await isha.click('[data-key=c-github] summary'); await isha.fill('form[data-key=github] [name=pat]', 'github_pat_brandnewbrandnewbrandnew'); await isha.fill('form[data-key=github] [name=code]', 'passcode number three'); await isha.click('form[data-key=github] .btn.go');
    await until(async () => (await unlockWithPasscode('passcodenumberthree', JSON.parse(gh.git(['show', 'data:access.json'])))).pat === 'github_pat_brandnewbrandnewbrandnew'); assert.notEqual(gh.head(), tree);
    await nav(isha, 'campaigns'); await isha.waitForSelector('.camp:has-text("Sample Workshop")'); assert.equal(await isha.locator('.banner.bad').count(), 0);
  });

  await t.test('nothing private ends up in public', async () => {
    assert.deepEqual(errors, []);
    const logs = gh.runs.map((r) => r.output || '').join('\n'); assert.ok(!/Sample Workshop|studio-form|6 months|499|Isha|Priya|gsk_|github_pat/.test(logs), 'the public logs say nothing');
    const all = gh.git(['log', '--format=%s', 'data']); assert.ok(!/Sample|Isha|Priya/.test(all));
    for (const f of gh.ls().filter((x) => x.path.startsWith('r/'))) assert.match(gh.git(['cat-file', 'blob', f.sha]), /^\{"v":1,/, `${f.path} is locked`);
    assert.deepEqual(gh.runs.filter((r) => r.conclusion !== 'success').map((r) => r.inputs.kind), []);
  });
});
