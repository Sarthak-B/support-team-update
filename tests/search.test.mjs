import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb, notesOf, noteLine, resolve, sessionState, matchSession, campaignState, fromPath, filePath, showTime } from '../core/records.mjs';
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
  const got = new Finder(notesOf(db, { now: NOW })).pick('sir ne bola studio 6 mahine free milega, mujhe kaise milega?', { campaign: 'five' });
  assert.ok(got.slice(0, 6).some((n) => n.text.includes('studio-form')), 'the form link');
  assert.ok(got.slice(0, 6).some((n) => n.text.includes('till Monday')), 'the correction');
  assert.ok(!got.some((n) => n.text.includes('certificate design')), 'nothing unrelated');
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
  assert.match(line, /^\[3\] \(said live at 1:12:40; Launch Lab\)/);
  assert.match(line, /his words/);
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
