import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE, serve, sh, world } from './world.mjs';
import { backed, iso } from '../agent/brief.mjs';
import { wanted, captionsPending } from '../agent/zoom.mjs';
import { outdated, voiceprint, sameVoice, pageChanges } from '../agent/jobs.mjs';
import { emptyDb } from '../core/records.mjs';
import { csvRows, checkUrl } from '../agent/page.mjs';
import { headOf, isPublic } from '../agent/links.mjs';

const PAGE = (price) => `<!doctype html><title>Sample Workshop</title><style>.pop{display:none}.bar{position:fixed;top:0}</style>
<div class="bar">Hurry up, register today</div><h1>Sample Workshop with Sir</h1><p>Live on <b>9th January</b> at 7:30 PM IST</p>
<div>Pass price ${price}<br>Includes the replay for 7 days</div><div class="timer"><span>00</span><span>Days</span><span>12</span><span>Hours</span></div>
<div class="pop">Exit offer: free bonus checklist for everyone who registers today</div>
<ul class="iti__country-list"><li>India (भारत)+91</li></ul><a href="/checkout?id=5">Reserve my seat now</a><a href="/checkout?id=5">Reserve my seat now</a>
<form><input placeholder="Your name"><input placeholder="WhatsApp number 9876543210"><button>Save my seat</button></form>
<iframe src="https://www.youtube.com/embed/abc"></iframe><script>document.title='Sample Workshop'</script>`;

test('a page link becomes facts, a brief, a calendar entry and questions for seniors', { timeout: 120000 }, async (t) => {
  const w = await world(); let price = '₹499';
  const web = await serve((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.statusCode = q.url.startsWith('/gone') ? 404 : 200; if (q.url.startsWith('/guard')) return r.end('<title>Just a moment...</title><p>Verify you are human</p>'); r.end(q.url.startsWith('/checkout') ? '<title>Checkout</title><h1>Pay ₹499</h1><p>Refund within 7 days if you did not attend</p><p>Pay by UPI or card on the next step</p>' : PAGE(price)); });
  t.after(() => web.close());
  await w.put('campaign', 'c1', { id: 'c1', name: 'New campaign', auto_name: true, created_at: new Date().toISOString(), by: 'Priya' });
  await w.put('page', 'p1', { id: 'p1', campaign: 'c1', url: `${web.url}/event`, by: 'Priya' });
  const a = await w.run('page', { ids: ['p1'], by: 'Priya', what: 'Reading the page' }, CLAUDE);
  assert.equal(a.code, 0, a.log);
  const read = (await w.all('read')).p1; const text = read.blocks.map((b) => b.t).join('\n');
  assert.match(text, /Pass price ₹499\nIncludes the replay for 7 days/);
  assert.ok(read.blocks.some((b) => b.hidden && /Exit offer/.test(b.t)), 'popups are read');
  assert.ok(!/भारत|\b00\b/.test(text), 'country lists and timers are left out');
  assert.equal(read.blocks.filter((b) => /Reserve my seat/.test(b.t)).length, 1);
  assert.equal(read.more.length, 1, 'the checkout page is read too');
  assert.ok(read.facts.some((f) => /Refund within 7 days/.test(f.t)));
  assert.ok((await w.all('thumb')).p1.img.length > 1000);
  const brief = (await w.all('brief')).c1;
  assert.equal(brief.offers[0].price, '₹499');
  assert.ok(!brief.offers.some((o) => o.price === '₹77,777' && !o.check), 'a price that is on no page is flagged');
  assert.ok(!brief.questions.some((q) => /88 days/.test(q.a)), 'made-up answers are dropped');
  assert.equal((await w.all('campaign')).c1.name, 'Sample Workshop');
  const s = Object.values(await w.all('session'));
  assert.equal(s.length, 1); assert.equal(s[0].start, '2027-01-09T19:30:00+05:30'); assert.equal(s[0].campaign, 'c1');
  const q = Object.values(await w.all('question'));
  assert.equal(q.length, 1); assert.equal(q[0].to, 'Saurabh sir'); assert.equal(q[0].status, 'open');
  const job = Object.values(await w.all('job'))[0];
  assert.equal(job.status, 'done'); assert.equal(job.by, 'Priya'); assert.equal(job.ai, 'Claude');
  assert.ok(!/Sample|499|127\.0/.test(a.log), 'nothing private in the public log');

  // the same page again: no second calendar entry, no repeated question; a changed price is reported
  price = '₹999';
  const b = await w.run('page', { ids: ['p1'] }, CLAUDE);
  assert.equal(b.code, 0, b.log);
  assert.equal(Object.values(await w.all('session')).length, 1);
  assert.equal(Object.values(await w.all('question')).length, 1);
  const ch = Object.values(await w.all('update')).find((u) => u.changed);
  assert.ok(ch.changed.added.some((l) => /₹999/.test(l)) && ch.changed.gone.some((l) => /₹499/.test(l)));

  // someone moved the session to another day by hand: the next brief leaves that alone
  const mine = Object.values(await w.all('session'))[0]; await w.put('session', mine.id, { ...mine, touched: true, start: '2027-01-12T20:00:00+05:30', replay_url: 'https://sb.flexifunnels.com/replay-x' });
  await w.run('campaign', { id: 'c1' }, CLAUDE); const kept = Object.values(await w.all('session')); assert.equal(kept.length, 1); assert.deepEqual([kept[0].start, kept[0].replay_url], ['2027-01-12T20:00:00+05:30', 'https://sb.flexifunnels.com/replay-x']);

  // a page that doesn't exist is explained, not a crash
  await w.put('page', 'p2', { id: 'p2', campaign: 'c1', url: `${web.url}/gone` });
  const c = await w.run('page', { ids: ['p2'] }, CLAUDE);
  assert.equal(c.code, 0);
  const bad = Object.values(await w.all('job')).find((j) => j.about.includes('p2'));
  assert.equal(bad.status, 'failed'); assert.match(bad.error.message, /404/);
  // a policy page belongs to no campaign, so it has a line of its own when it is read the first time
  await w.put('page', 'rules', { id: 'rules', campaign: '', kind: 'policy', url: `${web.url}/checkout` }); await w.run('page', { ids: ['rules'] }, CLAUDE);
  const news = () => w.all('update').then((u) => Object.values(u).filter((x) => x.page === 'rules')); assert.match((await news())[0].text, /^Read “Checkout”: \d+ facts? support can use\.$/); await w.run('page', { ids: ['rules'], force: true }, CLAUDE); assert.equal((await news()).length, 1, 'once');
  await w.put('page', 'p3', { id: 'p3', campaign: 'c1', url: `${web.url}/guard` });
  await w.run('page', { ids: ['p3'] }, CLAUDE);
  const shut = Object.values(await w.all('job')).find((j) => j.about.includes('p3')); assert.match(shut.error.message, /doesn’t let the agent in/); assert.match(shut.error.hint, /as a plan/);
});

const VTT = `WEBVTT\n\n1\n00:00:05.000 --> 00:00:09.000\nSaurabh Bhatnagar: Welcome to the workshop everyone\n\n2\n00:40:00.000 --> 00:40:09.000\nSaurabh Bhatnagar: Jo aaj live attend kar rahe hain unko Studio 6 months free milega.\n\n3\n00:40:20.000 --> 00:40:29.000\nSaurabh Bhatnagar: Storage ka paisa aapko khud dena hoga.\n`;
const CHAT = '00:39:00\tSaurabh Bhatnagar:\tBonus kit yahan hai https://sb.flexifunnels.com/bonus-kit\n' + Array.from({ length: 7 }, (_, i) => `00:4${i}:00\tPerson ${i}:\trecording kab milegi? 98765432${10 + i}\n`).join('');
test('Zoom recordings arrive by themselves: captions, chat links, and what isn’t on the page', { timeout: 120000 }, async (t) => {
  const w = await world(); const seen = [];
  const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 19) + 'Z';
  const z = await serve((q, r) => {
    seen.push(q.url); const send = (o, s = 200) => { r.statusCode = s; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
    if (q.url.startsWith('/oauth')) return q.headers.authorization === `Basic ${Buffer.from('id:secret').toString('base64')}` ? send({ access_token: 'tok' }) : send({ reason: 'Invalid client_id or client_secret' }, 400);
    if (q.headers.authorization !== 'Bearer tok') return send({ code: 124 }, 401);
    if (q.url.startsWith('/v2/users?')) return send({ users: [{ email: 'host@example.com' }, { email: 'second@example.com' }] });
    if (q.url.startsWith('/v2/users/host')) return send({ meetings: [
      { uuid: 'w1==', id: 91, topic: 'Sample Workshop LIVE', type: 5, start_time: day, duration: 95, share_url: 'https://zoom.us/rec/share/x', recording_files: [{ file_type: 'MP4', download_url: `${z.url}/dl/mp4`, recording_start: day }, { file_type: 'TRANSCRIPT', download_url: `${z.url}/dl/vtt`, recording_start: day }, { file_type: 'CHAT', download_url: `${z.url}/dl/chat`, recording_start: day }] },
      { uuid: 'team==', id: 92, topic: 'HR private call', type: 2, start_time: day, duration: 60, recording_files: [{ file_type: 'TRANSCRIPT', download_url: `${z.url}/dl/secret` }] },
      { uuid: 'new==', id: 93, topic: 'Just ended', type: 5, start_time: new Date(Date.now() - 2 * 3600000).toISOString(), duration: 60, recording_files: [{ file_type: 'MP4', download_url: 'x' }] }] });
    if (q.url.startsWith('/v2/users/second')) return send({ meetings: [] });
    if (q.url === '/dl/vtt') return r.end(VTT); if (q.url === '/dl/chat') return r.end(CHAT);
    return send({}, 404);
  });
  t.after(() => z.close());
  const env = { ...CLAUDE, ZOOM_ACCOUNT_ID: 'acc', ZOOM_CLIENT_ID: 'id', ZOOM_CLIENT_SECRET: 'secret', ZOOM_AUTH_URL: `${z.url}/oauth`, ZOOM_API_URL: `${z.url}/v2` };
  await w.put('campaign', 'c1', { id: 'c1', name: 'Sample Workshop', created_at: day, by: 'Priya' });
  await w.put('session', 's1', { id: 's1', campaign: 'c1', title: 'Sample Workshop live session', start: day, minutes: 120, status: 'planned', replay_url: 'https://sb.flexifunnels.com/replay', by: 'Priya' });
  const a = await w.run('watch', {}, env);
  assert.equal(a.code, 0, a.log);
  assert.ok(!seen.some((u) => u.includes('secret')), 'team meetings are never downloaded');
  const s = await w.all('session');
  assert.deepEqual(Object.keys(s), ['s1'], 'matched to the session already on the calendar');
  assert.equal(s.s1.replay_url, 'https://sb.flexifunnels.com/replay', 'the team’s replay link is kept');
  assert.ok(s.s1.has.captions && s.s1.has.chat && s.s1.status === 'done');
  const h = (await w.all('heard')).s1;
  assert.equal(h.points[0].t, 2400); assert.match(h.points[0].text, /6 months free/);
  assert.equal(h.asked[0].n, 4);
  const script = (await w.all('script')).s1;
  assert.ok(!JSON.stringify(script).match(/98765|Person \d/), 'no attendee names or numbers are kept');
  assert.deepEqual([script.links[0].url, script.links[0].label, script.links[0].by, script.chat.v], ['https://sb.flexifunnels.com/bonus-kit', 'Bonus kit yahan hai', 'team', 2]);
  const brief = (await w.all('brief')).c1;
  assert.match(brief.live_only[0].claim, /6 months free/); assert.ok(brief.live_only[0].src[0].startsWith('h:s1:'));
  const job = (await w.all('job')).watch;
  assert.equal(job.result.zoom.added, 1); assert.equal(job.result.zoom.waiting, 1);
  // nothing new: nothing is saved
  const n = sh(path.join(w.dir, 'seed'), 'git', 'rev-list', '--count', 'HEAD');
  const b = await w.run('watch', {}, env); assert.equal(b.code, 0, b.log);
  await w.all('job'); assert.ok(Number(sh(path.join(w.dir, 'seed'), 'git', 'rev-list', '--count', 'HEAD')) - Number(n) <= 1);
  // wrong details are explained in plain words
  await w.run('watch', {}, { ...env, ZOOM_CLIENT_SECRET: 'nope' });
  const bad = (await w.all('job')).watch.result.zoom_problem;
  assert.match(bad.hint, /Client Secret is wrong/);
});

test('what a link opens is read from the top of its page, and never from inside a private network', () => {
  assert.deepEqual(headOf('<title>Ad Writer &amp; More &#8211; Free</title><meta property="og:description" content="Write ads in a minute, it&#39;s free">'), { title: 'Ad Writer & More – Free', about: 'Write ads in a minute, it\'s free' });
  assert.deepEqual(headOf('<title>Home</title><h1>Build your <br>AI agent</h1>').title, 'Build your AI agent', 'a title that says nothing is passed over'); assert.equal(headOf('<title>Just a moment...</title>').title, ''); assert.equal(headOf('<title>Sign in - Accounts</title>').title, '');
  for (const a of ['10.0.0.4', '127.0.0.1', '169.254.169.254', '172.20.1.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) assert.ok(!isPublic([{ address: '8.8.8.8' }, { address: a }]), a); assert.ok(isPublic([{ address: '104.18.32.7' }, { address: '2606:4700::6812' }])); assert.ok(!isPublic([]));
});
test('chats read before the desk kept every link are read again, once, and each link is opened to learn what it is', { timeout: 120000 }, async (t) => {
  const w = await world(); const seen = []; const opened = [];
  const web = await serve((q, r) => {
    opened.push(q.url); r.setHeader('content-type', 'text/html; charset=utf-8'); if (q.url === '/go') { r.statusCode = 302; r.setHeader('location', '/ad-writer?ref=zoom'); return r.end(); } if (q.url === '/gone') { r.statusCode = 404; return r.end('<title>Not found</title>'); }
    if (q.url === '/sheet.pdf') { r.setHeader('content-type', 'application/pdf'); r.setHeader('content-disposition', 'inline; filename="Price sheet.pdf"'); return r.end('%PDF'); } if (q.url === '/trap') { r.statusCode = 302; r.setHeader('location', 'http://169.254.169.254/latest'); return r.end(); }
    return r.end(q.url.startsWith('/ad-writer') ? '<title>AI Ad Writer</title><meta name="description" content="Write an ad in a minute &amp; post it">' : '<title>Ravi&#39;s shop</title>');
  });
  const ago = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 19) + 'Z'; const tok = (q) => q.headers.authorization === 'Bearer tok';
  const chats = { one: `00:10:00\tMeera Shah:\thttps://sb.flexifunnels.com/form-a\n00:11:00\tMeera Shah:\thttps://sb.flexifunnels.com/form-b\n00:12:00\tMeera Shah:\thttps://sb.flexifunnels.com/form-c\n00:13:00\tSaurabh Bhatnagar:\t${web.url}/trap\n`,
    two: `00:20:00\tMeera Shah:\tYeh raha aaj ka tool\n00:20:05\tMeera Shah:\t${web.url}/go\n00:21:00\tRavi K:\tmy page ${web.url}/ravi\n00:22:00\tSaurabh Bhatnagar:\t${web.url}/sheet.pdf\n00:23:00\tSaurabh Bhatnagar:\tOld form ${web.url}/gone\n` };
  const z = await serve((q, r) => {
    seen.push(q.url); const send = (o) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); }; if (q.url.startsWith('/oauth')) return send({ access_token: 'tok' }); if (!tok(q)) { r.statusCode = 401; return r.end('{}'); }
    if (q.url.startsWith('/v2/users?')) return send({ users: [{ email: 'host@example.com' }] });
    const rec = (k, d) => ({ uuid: `${k}==`, id: 1, topic: `Class ${k}`, type: 5, start_time: ago(d), duration: 90, recording_files: [{ file_type: 'TRANSCRIPT', download_url: `${z.url}/dl/vtt`, recording_start: ago(d) }, { file_type: 'CHAT', download_url: `${z.url}/dl/${k}`, recording_start: ago(d) }] });
    if (q.url.startsWith('/v2/users/host')) return send({ meetings: [rec('one', 3), rec('two', 21)] }); if (q.url === '/dl/vtt') return r.end(VTT); if (chats[q.url.slice(4)]) return r.end(chats[q.url.slice(4)]); r.statusCode = 404; return r.end('{}');
  });
  t.after(() => { z.close(); web.close(); });
  for (const [k, d] of [['one', 3], ['two', 21], ['lost', 12]]) {
    await w.put('session', k, { id: k, campaign: '', title: `Class ${k}`, start: ago(d), minutes: 90, status: 'done', zoom: { uuid: `${k}==` }, has: { captions: true, chat: true } });
    await w.put('script', k, { id: k, source: 'recording', passages: [{ id: 0, t0: 1190, t1: 1210, rec: true, text: 'the words the agent heard itself' }], host: k === 'lost' ? [{ t: 5, text: 'Form https://sb.flexifunnels.com/lost-form', links: ['https://sb.flexifunnels.com/lost-form'] }] : [], asked: [] });
    await w.put('heard', k, { id: k, made_at: ago(1), ai: 'Claude', about: [], points: [{ t: 9, k: 'offer', text: 'Kept.', said: '', sure: true }], asked: [] });
  }
  const then = ago(20); await w.put('update', 'line', { id: 'line', kind: 'agent', campaign: '', session: 'two', text: 'Went through “Class two”: 1 thing support should know.', at: then, by: 'Agent' });
  const env = { ...CLAUDE, ZOOM_ACCOUNT_ID: 'acc', ZOOM_CLIENT_ID: 'id', ZOOM_CLIENT_SECRET: 'secret', ZOOM_AUTH_URL: `${z.url}/oauth`, ZOOM_API_URL: `${z.url}/v2` };
  const a = await w.run('watch', {}, env); assert.equal(a.code, 0, a.log); const k = await w.all('script');
  assert.ok(seen.some((u) => u.includes('recordings') && u.match(/from=([\d-]+)/)[1] <= ago(21).slice(0, 10)), 'Zoom is asked far enough back');
  assert.ok(Object.values(k).every((x) => x.chat.v === 2)); assert.ok(Object.values(k).every((x) => x.passages[0].text === 'the words the agent heard itself' && x.source === 'recording'), 'only what came from the chat is renewed');
  const two = Object.fromEntries(k.two.links.map((l) => [l.url.split('/').pop(), l]));
  assert.deepEqual([two.go.by, two.go.label, two.go.title, two.go.about], ['team', 'Yeh raha aaj ka tool', 'AI Ad Writer', 'Write an ad in a minute & post it'], 'Meera is known from the other chat'); assert.match(two.go.leads, /\/ad-writer/);
  assert.equal(two['sheet.pdf'].title, 'Price sheet.pdf'); assert.ok(two.gone.gone); assert.deepEqual([two.ravi.by, two.ravi.title], ['chat', 'Ravi’s shop'.replace('’', "'")]);
  assert.ok(!k.one.links.find((l) => /trap/.test(l.url)).title, 'a link that leads to a private address isn’t followed'); assert.equal(k.lost.links[0].label, 'Form', 'Zoom no longer has this one, so what was kept is used');
  assert.ok(!/Ravi K|Meera/.test(JSON.stringify(Object.values(k).map(({ chat, ...x }) => x)).replace(/Ravi's shop/g, '')), 'no names next to what was said');
  const told = Object.values(await w.all('update')); assert.match(told.find((u) => u.id === 'line').text, /1 thing support should know and 3 links from the chat/); assert.equal(told.find((u) => u.id === 'line').at, then, 'an old line is renewed without becoming news');
  const news = told.filter((u) => /past webinars again/.test(u.text)); assert.equal(news.length, 1); assert.match(news[0].text, /chat of 2 past webinars again and kept every link: 7 links the team posted/);
  assert.equal((await w.all('heard')).two.points[0].text, 'Kept.'); assert.match(a.log, /::notice title=Chats::2 read again, 0 new, 9 links, 8 from the team, \d of \d+ opened/); assert.ok(!/form-a|ad-writer|Ad Writer|Meera|Ravi|Class|lost/.test(a.log), 'only numbers in the public log');
  const before = [seen.filter((u) => u.startsWith('/dl')).length, opened.length]; const b = await w.run('watch', {}, env); assert.equal(b.code, 0, b.log); assert.deepEqual([seen.filter((u) => u.startsWith('/dl')).length, opened.length], before, 'once is enough'); assert.ok(!/::notice/.test(b.log));
  assert.equal((await w.all('job')).watch.result.chats, 2);
});

test('uploaded captions, past queries, deep answers and the connection check', { timeout: 120000 }, async () => {
  const w = await world();
  await w.put('campaign', 'c1', { id: 'c1', name: 'Sample Workshop', created_at: new Date().toISOString(), note: 'Studio is free for 6 months only for people who attended live.' });
  await w.put('session', 's1', { id: 's1', campaign: 'c1', title: 'Day 1', start: new Date(Date.now() - 86400000).toISOString(), status: 'done' });
  await w.put('script', 's1', { id: 's1', raw: '[00:10] Welcome\n[12:00] Attend karne walon ko studio 6 months free', host: [], asked: [] });
  const a = await w.run('session', { id: 's1' }, CLAUDE); assert.equal(a.code, 0, a.log);
  assert.equal((await w.all('heard')).s1.points[0].t, 720);
  assert.ok((await w.all('brief')).c1.live_only.length, 'the brief follows');
  const line = async () => Object.values(await w.all('update')).filter((u) => u.session === 's1'); const [one] = await line(); assert.match(one.text, /^Went through “Day 1” of \d+ \w+: 1 thing support should know\.$/);
  await w.run('session', { id: 's1' }, CLAUDE); const again = await line(); assert.equal(again.length, 1, 'gone through again: the same line is renewed'); assert.equal(again[0].id, one.id);
  // the team posts an update: the brief is written again by itself, with the update in it
  const wrote = (await w.all('brief')).c1.made_at; await w.put('update', 'u1', { id: 'u1', kind: 'team', campaign: 'c1', text: 'Studio is free for 3 months, not 6.', by: 'Priya', at: new Date().toISOString() });
  const b = await w.run('watch', {}, CLAUDE); assert.equal(b.code, 0, b.log); const now = (await w.all('brief')).c1.made_at; assert.ok(now > wrote, 'a newer brief'); await w.run('watch', {}, CLAUDE); assert.equal((await w.all('brief')).c1.made_at, now, 'and only once');
  await w.put('bank', 'b1', { id: 'b1', rows: [{ q: 'recording kab milegi' }, { q: 'replay link please', n: 3 }] });
  await w.run('bank', {}, CLAUDE); assert.equal((await w.all('pattern')).all.total, 4);
  await w.run('ask', { q: 'agent free me milega kya? mera number 9876543210', campaign: 'c1', by: 'Priya' }, CLAUDE);
  const ask = Object.values(await w.all('job')).find((j) => j.kind === 'ask');
  assert.equal(ask.result.found, 'yes'); assert.equal(ask.result.lang, 'hinglish'); assert.ok(ask.result.notes[1].text);
  await w.run('check', {}, CLAUDE);
  const check = Object.values(await w.all('job')).find((j) => j.kind === 'check').result;
  assert.ok(check.claude.ok); assert.equal(check.groq.ok, false); assert.equal(check.zoom.message, 'Not connected');
  const none = await w.run('campaign', { id: 'c1' }); assert.equal(none.code, 0, none.log);
  const empty = await w.run('watch', {}, { SUPPORT_DATA_KEY: '' }); assert.equal(empty.code, 0); assert.match(empty.log, /isn’t set up yet/);
});

test('when Claude is at its limit, Groq takes over', { timeout: 60000 }, async (t) => {
  const w = await world(); let asked = 0;
  const g = await serve((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { asked++; r.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ themes: [{ theme: 'Replay', count: 2, examples: ['x'], why: '' }] }) } }] })); }); });
  t.after(() => g.close());
  await w.put('bank', 'b1', { id: 'b1', rows: [{ q: 'recording kab milegi' }] });
  const home = path.join(w.dir, 'claude-limit'); fs.mkdirSync(home);
  const r = await w.run('bank', {}, { ...CLAUDE, HOME: home, GROQ_API_KEY: 'k', GROQ_URL: g.url });
  assert.equal(r.code, 0, r.log); assert.equal(asked, 1);
  assert.equal((await w.all('pattern')).all.ai, 'Groq');
});

test('a brief is behind when the team said something since, or took something back', () => {
  const db = emptyDb(); const at = (h) => new Date(Date.now() - h * 3600000).toISOString(); db.campaign.c = { id: 'c', name: 'C', created_at: at(50) }; db.brief.c = { id: 'c', made_at: at(5), fine_print: [{ point: 'x', src: ['p:1:0'] }] };
  db.update.a = { id: 'a', kind: 'agent', campaign: 'c', at: at(1) }; db.update.o = { id: 'o', kind: 'team', campaign: 'other', at: at(1) }; assert.deepEqual(outdated(db), []);
  db.update.u = { id: 'u', kind: 'team', campaign: 'c', at: at(1) }; assert.deepEqual(outdated(db), ['c']); db.update.u.at = at(9); assert.deepEqual(outdated(db), []);
  db.answer.x = { id: 'x', campaign: 'c', at: at(2) }; assert.deepEqual(outdated(db), ['c']); delete db.answer.x; db.brief.c.fine_print[0].src = ['u:u']; assert.deepEqual(outdated(db), []); delete db.update.u; assert.deepEqual(outdated(db), ['c']);
  db.campaign.c.status = 'ended'; assert.deepEqual(outdated(db), []);
});

test('small rules', () => {
  assert.ok(backed('9 weeks, ₹1,999', 'nine weeks for ₹1999')); assert.ok(!backed('5 weeks', 'nine weeks'));
  assert.equal(iso('2027-01-03 19:30'), '2027-01-03T19:30:00+05:30'); assert.equal(iso('3rd January'), '');
  assert.ok(!wanted({ topic: 'Team sync', type: 2, duration: 60 })); assert.ok(wanted({ topic: 'Mentoring Day 4', type: 8, duration: 60 }, { topics: 'mentoring' })); assert.ok(!wanted({ topic: 'Test', type: 5, duration: 4 }));
  assert.ok(captionsPending({ start_time: new Date().toISOString(), duration: 1, recording_files: [] }));
  const say = (x) => ({ passages: [{ text: Array.from({ length: 400 }, (_, i) => `${x}word${i % 97}x${String.fromCharCode(97 + (i * 7) % 26)}`).join(' ') }] });
  assert.ok(sameVoice(voiceprint(say('a')), voiceprint(say('a'))) === 1 && sameVoice(voiceprint(say('a')), voiceprint(say('b'))) < 0.3);
  assert.deepEqual(csvRows('a,"b, ""c""",d\n1,2,3'), [['a', 'b, "c"', 'd'], ['1', '2', '3']]);
  assert.deepEqual(pageChanges({ blocks: [{ t: 'Price ₹1' }] }, { blocks: [{ t: 'Price ₹2' }] }), { added: ['Price ₹2'], gone: ['Price ₹1'] });
  assert.throws(() => checkUrl('http://192.168.1.1')); assert.throws(() => checkUrl('file:///etc/passwd')); assert.equal(checkUrl('sb.flexifunnels.com/x').href, 'https://sb.flexifunnels.com/x');
});
