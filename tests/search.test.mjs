import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb, notesOf, noteLine, resolve, sessionState, matchSession, campaignState, fromPath, filePath, showTime, sourcesOf } from '../core/records.mjs';
import { Finder } from '../core/search.mjs';
import { groqJson, waitFrom, readJson, resetCooling } from '../core/groq.mjs';

const NOW = Date.parse('2027-01-05T10:00:00+05:30');
function desk() {
  const db = emptyDb();
  db.campaign.five = { id: 'five', name: 'Launch Lab', created_at: '2026-12-31T10:00:00Z' };
  db.campaign.old = { id: 'old', name: 'Old Challenge', created_at: '2026-09-01T10:00:00Z' };
  db.page.reg = { id: 'reg', campaign: 'five', url: 'https://sb.flexifunnels.com/launch-lab', kind: 'register' };
  db.page.terms = { id: 'terms', url: 'https://official.flexifunnels.com/terms-of-use', kind: 'policy' };
  db.read.reg = { id: 'reg', url: 'https://sb.flexifunnels.com/launch-lab', title: 'Launch Lab', facts: [
    { k: 'date', t: 'The live session is on 3 January 2027 at 7:30 PM IST.', q: '3rd January | 7:30 PM' },
    { k: 'bonus', t: 'Everyone who registers gets the Funnel Checklist.', q: 'Free Funnel Checklist' }], blocks: [{ h: 1, t: 'Launch Lab: your first online product' }] };
  db.read.terms = { id: 'terms', url: 'https://official.flexifunnels.com/terms-of-use', title: 'Terms', facts: [{ k: 'refund', t: 'Cancelling an annual plan early gives no pro-rated refund.', q: 'not be entitled to any pro-rated refund' }], blocks: [] };
  db.session.s1 = { id: 's1', campaign: 'five', title: 'Launch Lab session', start: '2027-01-03T19:30:00+05:30', minutes: 150, replay_url: 'https://sb.flexifunnels.com/launch-lab-replay', zoom: {} };
  db.heard.s1 = { id: 's1', points: [{ t: 4360, k: 'who', text: 'People who attended live get 6 months of free access to Studio; storage is paid separately.', said: 'jo attend kar rahe hain unko studio 6 months free' }] };
  db.script.s1 = { id: 's1', passages: [{ id: 0, t0: 4360, t1: 4420, text: 'जो लोग अटेंड कर रहे हैं उनको स्टूडियो छह महीने फ्री मिलेगा, स्टोरेज का पैसा खुद देना होगा' }], host: [{ t: 4400, text: 'Bonus kit: https://sb.flexifunnels.com/bonus-kit', links: ['https://sb.flexifunnels.com/bonus-kit'] }], asked: [] };
  db.answer.x = { id: 'x', campaign: '', q: 'Do I get a certificate?', also: ['certificate milega kya'], a: 'Certificates are sent by email within 7 days.', by: 'Arman sir', at: '2027-01-04T10:00:00Z' };
  return db;
}

test('a Hinglish question finds what Sir said, the page and the team’s answer', () => {
  const db = desk(); const f = new Finder(notesOf(db, { now: NOW }));
  const a = f.pick('studio free me kitne mahine milega?', { campaign: 'five' });
  assert.equal(a[0].type, 'heard');
  assert.ok(a.some((n) => n.type === 'script'), 'the Hindi captions are found as well');
  assert.equal(f.pick('recording kab milegi')[0].type, 'calendar');
  assert.equal(f.pick('paisa wapas milega?')[0].origin, 'policy');
  assert.equal(f.ready('sir certificate milega kya?')[0].note.by, 'Arman sir');
  assert.equal(f.ready('domain connect nahi ho raha').length, 0);
});
test('the link Sir posted and a later correction travel with the answer', () => {
  const db = desk();
  db.script.s1.host.push({ t: 4410, text: 'Studio access form: https://sb.flexifunnels.com/studio-form', links: ['https://sb.flexifunnels.com/studio-form'] });
  db.update.u = { id: 'u', campaign: 'five', kind: 'team', text: 'The Studio access form stays open till Monday, not Sunday.', by: 'Arman sir', at: '2027-01-04T10:00:00Z' };
  db.update.z = { id: 'z', campaign: 'five', kind: 'team', text: 'The certificate design is ready.', by: 'Arman sir', at: '2027-01-04T10:00:00Z' };
  for (let i = 0; i < 9; i++) db.brief.five = { id: 'five', who_gets_what: Array.from({ length: 4 }, (_, k) => ({ who: `Attended live ${k}`, gets: '6 months of free Studio access', condition: 'storage is extra', src: ['h:s1:0'] })), fine_print: [{ point: 'Studio is free, storage is not', why: '', src: ['h:s1:0'] }] };
  const got = new Finder(notesOf(db, { now: NOW }), { now: NOW }).pick('sir ne bola studio 6 mahine free milega, mujhe kaise milega?', { campaign: 'five' });
  assert.ok(got.slice(0, 6).some((n) => n.text.includes('studio-form')), 'the form link');
  assert.ok(got.slice(0, 6).some((n) => n.text.includes('till Monday')), 'the correction');
  assert.ok(got.findIndex((n) => n.text.includes('certificate design')) >= got.length - 2, 'other news comes last');
  assert.ok(got.filter((n) => n.src?.[0] === 'h:s1:0' && n.type !== 'heard').length <= 2, 'the same point isn’t repeated');
});
test('"kitne baje" asks for a time, "kitne ka" for a price', () => {
  const db = desk();
  db.session.s0 = { id: 's0', campaign: 'old', title: 'Old Challenge session', start: '2026-09-03T19:30:00+05:30', minutes: 90 };
  db.session.s2 = { id: 's2', campaign: 'five', title: 'Launch Lab day 2', start: '2027-01-06T19:30:00+05:30', minutes: 90 };
  db.read.reg.facts.push({ k: 'price', t: 'The Starter Pass costs ₹4,999.', q: '₹4,999' });
  const f = new Finder(notesOf(db, { now: NOW }));
  assert.deepEqual([f.pick('kal ka session kitne baje hai')[0].type, f.pick('kal ka session kitne baje hai')[0].session], ['calendar', 's2']);
  assert.match(f.pick('starter pass kitne ka hai')[0].text, /4,999/);
});
test('choosing a campaign hides the others but keeps policies', () => {
  const db = desk();
  db.answer.y = { id: 'y', campaign: 'old', q: 'studio free months', a: 'Old answer', by: 'x' };
  const f = new Finder(notesOf(db, { now: NOW }));
  assert.ok(!f.find('studio free months', { campaign: 'five' }).some((r) => r.note.campaign === 'old'));
  assert.ok(f.find('refund annual plan', { campaign: 'five' }).some((r) => r.note.origin === 'policy'));
});
test('notes tell the AI where they come from', () => {
  const db = desk(); const notes = notesOf(db, { now: NOW });
  const line = noteLine(notes.find((n) => n.type === 'heard'), 3, db);
  assert.match(line, /^\[3\] \(said live on 3 Jan at 1:12:40; Launch Lab\)/);
  assert.match(line, /his words/);
});
// ---------------------------------------------------------------- updates are for the AI, not only for show
const ist = (day, time = '10:00') => `2027-01-${day}T${time}:00+05:30`;
const ask = (db, q, opts = {}) => new Finder(notesOf(db, { now: NOW }), { now: NOW }).pick(q, opts);
const told = (db, q, opts) => ask(db, q, opts).map((n, i) => noteLine(n, i + 1, db)).join('\n');

test('the team’s latest updates reach the AI with every question, whatever words it uses', () => {
  const db = desk();
  db.update.u1 = { id: 'u1', campaign: 'five', kind: 'team', text: 'Aaj ka session 9 PM par shift ho gaya hai.', by: 'Isha', at: ist('05', '09:00') };
  db.update.u2 = { id: 'u2', campaign: '', kind: 'team', text: 'Payment page is down till 6 PM.', by: 'Isha', at: ist('04') };
  db.update.old = { id: 'old', campaign: 'five', kind: 'team', text: 'The poster is being printed.', by: 'Isha', at: '2026-12-10T10:00:00Z' };
  db.update.other = { id: 'other', campaign: 'old', kind: 'team', text: 'The challenge group is closed.', by: 'Isha', at: ist('05', '09:30') };
  for (const q of ['link nahi mila mujhe', 'certificate milega kya', 'studio free months', 'xyz']) {
    const text = told(db, q, { campaign: 'five' });
    assert.match(text, /latest update, confirmed by Isha on 5 Jan; Launch Lab\) Aaj ka session 9 PM/, q); assert.match(text, /Payment page is down/, q);
    assert.ok(!/poster|challenge group/.test(text), `${q}: nothing old, nothing from another campaign`);
  }
  // nothing chosen: news of campaigns that are running comes along, news of ended ones doesn't
  assert.match(told(db, 'link nahi mila mujhe', { lean: { five: 0.3, old: -0.25 } }), /9 PM/); assert.ok(!/challenge group/.test(told(db, 'link nahi mila mujhe', { lean: { five: 0.3, old: -0.25 } })));
  const many = desk(); for (let i = 0; i < 40; i++) many.update[`m${i}`] = { id: `m${i}`, campaign: 'five', kind: 'team', text: `News number ${i} about something else entirely. `.repeat(6), by: 'Isha', at: ist('04', `${String(i % 24).padStart(2, '0')}:${String(i).padStart(2, '0')}`) };
  const notes = ask(many, 'studio free me kitne mahine milega?', { campaign: 'five' }); assert.equal(notes[0].type, 'heard', 'the answer still comes first'); assert.ok(notes.filter((n) => n.news).length <= 3, 'a few, so the answer isn’t buried');
});
test('a page that changed: the AI knows what it says now and what it said before', () => {
  const db = desk();
  db.update.c1 = { id: 'c1', campaign: 'five', kind: 'agent', by: 'Agent', text: 'The page “Launch Lab” changed.', at: ist('03'), page: 'reg', changed: { added: ['Starter Pass ₹5,999'], gone: ['Starter Pass ₹6,999'] } };
  db.update.c2 = { id: 'c2', campaign: 'five', kind: 'agent', by: 'Agent', text: 'The page “Launch Lab” changed.', at: ist('04'), page: 'reg', changed: { added: ['Starter Pass ₹4,999'], gone: ['Starter Pass ₹5,999'] } };
  const text = told(db, 'starter pass ka price page par alag dikh raha hai', { campaign: 'five' });
  assert.match(text, /changed on 4 Jan; Launch Lab\).*Now it says “Starter Pass ₹4,999”\. It no longer says “Starter Pass ₹5,999”/); assert.ok(!/6,999/.test(text), 'only the newest change counts');
  db.page.reg.hidden = true; assert.ok(!/4,999/.test(told(db, 'starter pass price', { campaign: 'five' })), 'a page that was removed isn’t used');
});
test('"kal ke webinar mein kya bataya" is answered from that whole session', () => {
  const db = desk();
  const hear = (id, title, day, about, text) => { db.session[id] = { id, campaign: '', title, start: ist(day, '19:30'), minutes: 90, status: 'done' }; db.heard[id] = { id, about: [about], points: [{ t: 60, k: 'agenda', text: 'He taught funnels.' }, { t: 120, k: 'offer', text }] }; };
  hear('a', 'Welcome Class', '02', 'Setting up the account.', 'Everyone gets a setup call.'); hear('b', 'Welcome Class', '04', 'Connecting a domain.', 'Domain help is free this month.'); hear('c', 'Growth Class', '03', 'Running ads.', 'The ads checklist is free.');
  const first = (q) => ask(db, q).slice(0, 2).map((n) => (n.type === 'digest' ? n.session : n.type));
  assert.equal(first('kal ke webinar me kya bataya?')[0], 'b'); assert.equal(first('what was covered in the last webinar')[0], 'b'); assert.equal(first('growth class me kya sikhaya')[0], 'c');
  assert.deepEqual(first('welcome class mein kya bataya tha').sort(), ['a', 'b']);
  assert.match(told(db, 'kal ke webinar me kya bataya?'), /^\[1\] \(said live on 4 Jan; Welcome Class\) “Welcome Class”, .*About: Connecting a domain\. Main points: Domain help is free this month\./);
  assert.notEqual(first('sir ne webinar me kya bola tha studio free hai?')[0], 'digest'); assert.ok(!ask(db, 'sir ne webinar me kya bola tha studio free hai?')[0].key.startsWith('d:'), 'one thing he said is answered from that point');
});
test('said in every session: the newest one is used, once', () => {
  const db = desk(); delete db.heard.s1; delete db.script.s1;
  for (const [i, day] of ['28', '30', '04'].entries()) { const id = `w${i}`; db.session[id] = { id, campaign: '', title: 'Welcome Class', start: day === '04' ? ist('04', '19:30') : `2026-12-${day}T19:30:00+05:30`, minutes: 60, status: 'done' }; db.heard[id] = { id, about: [], points: [{ t: 50, k: 'offer', text: day === '04' ? 'New members get a free setup call within 7 days.' : 'New members get a free setup call in 7 days.' }] }; }
  const calls = ask(db, 'setup call free hai kya').filter((n) => n.type === 'heard'); assert.equal(calls.length, 1); assert.equal(calls[0].session, 'w2');
  // said in other words in an older edition of the same webinar: the newest edition still comes first
  db.heard.w0.points[0].text = 'Setup call is free, setup call free for all.'; db.heard.w1.points = []; assert.equal(ask(db, 'setup call free hai kya').find((n) => n.type === 'heard').session, 'w2');
});
test('an answer prepared before an update about the same thing isn’t offered as ready', () => {
  const db = desk();
  db.brief.five = { id: 'five', made_at: ist('03'), questions: [{ q: 'Is the Starter Pass price ₹4,999?', a: 'Yes, the Starter Pass costs ₹4,999.', src: ['p:reg:0'] }] };
  const f = () => new Finder(notesOf(db, { now: NOW }), { now: NOW });
  assert.equal(f().ready('starter pass price ₹4,999 hai?', { campaign: 'five' }).length, 1);
  db.update.p = { id: 'p', campaign: 'five', kind: 'team', text: 'Starter Pass price is ₹5,999 from today.', by: 'Isha', at: ist('04') };
  assert.equal(f().ready('starter pass price ₹4,999 hai?', { campaign: 'five' }).length, 0);
  assert.equal(f().ready('certificate milega kya', { campaign: 'five' })[0].note.by, 'Arman sir', 'other answers stay');
});
test('nothing on the desk is left out of what the AI can use', () => {
  const db = desk(); const at = ist('04');
  Object.assign(db.campaign.five, { note: 'Zebra seats are reserved.', by: 'Isha', note_at: at });
  db.brief.five = { id: 'five', made_at: at, offers: [{ name: 'Yak pass', price: '₹1', src: ['p:reg:0'] }], bonuses: [{ name: 'Walrus kit', who: 'all', src: ['p:reg:1'] }], who_gets_what: [{ who: 'Otters', gets: 'a badge', src: ['h:s1:0'] }], fine_print: [{ point: 'Lemur storage is extra', src: ['h:s1:0'] }], live_only: [{ claim: 'Panda access', src: ['h:s1:0'] }], mixups: [{ thinks: 'Koala is free', actually: 'It is not', say: '', src: ['h:s1:0'] }], questions: [{ q: 'Is there a giraffe?', a: 'Yes, a giraffe.', src: ['p:reg:0'] }], refund: { text: 'Badger refunds take 7 days.', src: ['p:terms:0'] }, join: { text: 'Join with the moose form.', src: ['p:reg:0'] }, links: [{ label: 'Falcon page', url: 'https://x.test/falcon', src: ['p:reg:0'] }] };
  db.read.reg.facts.push({ k: 'other', t: 'Hippo is on the page.', q: '' }); db.read.reg.blocks.push({ h: 0, t: 'Rhino wrote this line.' }); db.read.reg.more = [{ url: 'u', title: 'Checkout', blocks: [{ h: 0, t: 'Camel checkout.' }] }]; db.read.reg.images = [{ text: 'Tiger picture.' }]; db.read.reg.links = [{ text: 'Ostrich button', url: 'https://x.test/o' }]; db.script.s1.links = [{ url: 'https://x.test/gecko', t: 3, n: 1, by: 'team', label: 'Gecko form' }, { url: 'https://x.test/bare', t: 4, n: 1, by: 'team', label: '', title: 'Flamingo sheet' }, { url: 'https://x.test/heron-page', t: 5, n: 1, by: 'chat', label: '' }];
  db.heard.s1.points.push({ t: 9, k: 'bonus', text: 'Puffin bonus for all.' }); db.script.s1.passages.push({ id: 1, t0: 5, t1: 9, text: 'Meerkat was mentioned.' }); db.script.s1.host.push({ t: 3, text: 'Gecko form https://x.test/gecko', links: ['https://x.test/gecko'] });
  db.session.s1.note = 'Bring a parrot.'; db.answer.y = { id: 'y', campaign: 'five', q: 'Is there an iguana?', a: 'The iguana is real.', by: 'Isha', at };
  db.update.t = { id: 't', campaign: 'five', kind: 'team', text: 'Lobster night is on.', by: 'Isha', at }; db.update.c = { id: 'c', campaign: 'five', kind: 'agent', page: 'reg', changed: { added: ['Squid day'], gone: [] }, text: 'x', at };
  for (const w of 'zebra yak walrus otters lemur panda koala giraffe badger moose falcon hippo rhino camel tiger puffin meerkat gecko parrot iguana lobster squid ostrich flamingo heron'.split(' ')) assert.match(told(db, w, { campaign: 'five' }), new RegExp(w, 'i'), w);
  const whole = ask(db, 'hello', { campaign: 'five', whole: true, budget: 40000, max: 320 }); const all = notesOf(db, { now: NOW }); assert.ok(whole.length >= all.length - 1, `an AI that can read it all gets it all: ${whole.length} of ${all.length}`);
  // taken back: what rested on it goes too
  db.brief.five.offers = [{ name: 'Lobster offer', price: '₹9', src: ['u:t'] }]; assert.match(told(db, 'lobster offer', { campaign: 'five' }), /Lobster offer/); delete db.update.t; assert.ok(!/lobster/i.test(told(db, 'lobster offer', { campaign: 'five' })));
});
test('which update, session or page a reply rested on', () => {
  const db = desk(); db.update.t = { id: 't', campaign: 'five', kind: 'team', text: 'Studio form is open.', by: 'Isha', at: ist('04') };
  db.brief.five = { id: 'five', made_at: ist('04'), fine_print: [{ point: 'Studio storage is extra', src: ['h:s1:0', 'u:t'] }] }; const notes = notesOf(db, { now: NOW }); const of = (type) => sourcesOf(notes.find((n) => n.type === type));
  assert.deepEqual([of('update'), of('heard'), of('link'), of('pagefact'), of('fact').sort(), of('calendar')], [['u:t'], ['s:s1'], ['s:s1'], ['p:reg'], ['s:s1', 'u:t'], []]);
});
test('the AI is told which words were misheard, and which sessions nobody has gone through', () => {
  const db = desk(); const line = (type) => { const n = notesOf(db, { now: NOW }).find((x) => x.type === type); return noteLine(n, 1, db); };
  assert.ok(!/rough/.test(line('heard') + line('script'))); db.script.s1.unclear = true; assert.match(line('heard'), /said live on 3 Jan at 1:12:40, rough captions/); assert.match(line('script'), /rough captions/);
  db.script.s1.ears = { all: [0, 4200], heard: [4200], left: true }; db.script.s1.passages[0].rec = true; assert.ok(!/rough/.test(line('heard') + line('script')), 'the recording itself was heard here');
  assert.ok(!/isn’t in these notes/.test(line('calendar'))); delete db.heard.s1; assert.match(told(db, 'launch lab session kab hua tha'), /What was said in it isn’t in these notes yet/);
});
test('brief codes lead back to the exact words', () => {
  const db = desk();
  assert.deepEqual([resolve(db, 'p:reg:1').origin, resolve(db, 'p:terms:0').origin, resolve(db, 'h:s1:0').origin, resolve(db, 'a:x').origin], ['page', 'policy', 'live', 'senior']);
  assert.equal(resolve(db, 'h:s1:0').at, 4360);
  assert.equal(resolve(db, 'p:gone:1'), null);
});
test('calendar states and Zoom matching', () => {
  const db = desk();
  assert.equal(sessionState(db.session.s1, NOW), 'done');
  assert.equal(sessionState(db.session.s1, Date.parse('2027-01-03T20:00:00+05:30')), 'live');
  assert.equal(sessionState(db.session.s1, Date.parse('2027-01-02T20:00:00+05:30')), 'upcoming');
  assert.equal(campaignState(db.campaign.five, db, NOW), 'on');
  assert.equal(campaignState(db.campaign.old, db, NOW), 'ended');
  assert.equal(matchSession(Object.values(db.session), { start: '2027-01-03T13:52:00Z', topic: 'Launch Lab LIVE', uuid: 'u1' })?.id, 's1');
  assert.equal(matchSession(Object.values(db.session), { start: '2027-01-04T13:52:00Z', topic: 'Launch Lab LIVE', uuid: 'u1' }), null);
  assert.equal(showTime('2027-01-03T19:30:00+05:30'), '7:30 PM');
  assert.deepEqual(fromPath(filePath('brief', 'a-1')), { col: 'brief', id: 'a-1' });
  assert.equal(fromPath('r/evil/../x.json'), null);
});

const reply = (status, body, headers = {}) => ({ ok: status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), headers: new Map(Object.entries(headers)) });
const good = (o) => reply(200, { choices: [{ message: { content: JSON.stringify(o) } }], usage: { total_tokens: 10 } });
test('Groq: when one model is at its limit the next one answers', async () => {
  resetCooling(); const used = [];
  const fetchFn = async (_, o) => { const m = JSON.parse(o.body).model; used.push(m); return m.includes('120b') ? reply(429, { error: { message: 'Rate limit reached. Please try again in 2m3.5s.' } }) : good({ ok: 1 }); };
  const r = await groqJson({ key: 'k', prompt: 'x', fetchFn });
  assert.equal(r.model, 'qwen/qwen3.8-27b');
  await groqJson({ key: 'k', prompt: 'x', fetchFn });
  assert.equal(used.filter((m) => m.includes('120b')).length, 1, 'doesn’t ask a tired model again');
});
test('Groq: clear errors for a bad key, a used-up limit and broken JSON', async () => {
  resetCooling();
  await assert.rejects(groqJson({ key: 'k', prompt: 'x', fetchFn: async () => reply(401, 'no') }), (e) => e.kind === 'bad-key');
  await assert.rejects(groqJson({ key: 'k', prompt: 'x', fetchFn: async () => reply(429, 'Please try again in 7.66s') }), (e) => e.kind === 'limit' && e.wait >= 7);
  resetCooling(); let n = 0;
  const r = await groqJson({ key: 'k', prompt: 'x', fetchFn: async () => (n++ ? good({ a: 2 }) : reply(200, { choices: [{ message: { content: 'sorry' } }] })) });
  assert.equal(r.data.a, 2);
  resetCooling(); let tried = 0;
  await groqJson({ key: 'k', prompt: 'x', fetchFn: async (_, o) => { tried++; return JSON.parse(o.body).reasoning_effort ? reply(400, 'reasoning_effort is not supported') : good({}); } });
  assert.equal(tried, 2);
  assert.equal(waitFrom('try again in 1h2m3s'), 3723000);
  assert.equal(waitFrom('try again in 850ms'), 850);
  assert.deepEqual(readJson('<think>hm</think>```json\n{"a":1}\n```'), { a: 1 });
});
