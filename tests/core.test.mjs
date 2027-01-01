import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core/crypto.mjs';
import * as T from '../core/text.mjs';
import * as V from '../core/captions.mjs';

test('records lock and unlock, and only in their own place', async () => {
  const key = await C.importDataKey(C.newDataKey());
  const rec = { title: 'नया प्रोडक्ट', offers: [1, 2, 3], long: 'x'.repeat(5000) };
  const env = await C.seal(key, 'campaign/abc', rec);
  assert.deepEqual(await C.unseal(key, 'campaign/abc', env), rec);
  assert.ok(JSON.stringify(env).length < 600, 'compressed before locking');
  assert.ok(!JSON.stringify(env).includes('offers'));
  await assert.rejects(C.unseal(key, 'campaign/other', env));
  await assert.rejects(C.unseal(await C.importDataKey(C.newDataKey()), 'campaign/abc', env));
});

test('the team passcode opens the desk however it is typed', async () => {
  const code = C.suggestPasscode();
  assert.match(code, /^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/);
  const env = await C.lockWithPasscode(code, { dataKey: 'k' }, 2000);
  assert.deepEqual(await C.unlockWithPasscode(code.toLowerCase().replace(/-/g, ' '), env), { dataKey: 'k' });
  await assert.rejects(C.unlockWithPasscode('wrong-passcode-123', env), /didn’t open/);
  await assert.rejects(C.lockWithPasscode('short', {}), /at least 12/);
  const print = await C.passcodePrint('Admin-Code-2027', undefined, 2000);
  assert.ok(await C.passcodeMatches('admin code 2027', print));
  assert.ok(!(await C.passcodeMatches('admin code 2026', print)));
});

test('Hindi captions, Hinglish questions and English pages share search keys', () => {
  const has = (a, b) => T.likeness(a, b);
  assert.ok(has('studio free me kitne mahine milega', 'स्टूडियो छह महीने फ्री मिलेगा') > 0.5);
  assert.ok(has('recording kab milegi', 'When will I get the replay?') > 0.4);
  assert.ok(has('paisa wapas milega kya', 'Is there a refund?') > 0.3);
  assert.ok(has('certificate milega?', 'domain kaise connect kare') < 0.2);
  assert.ok(has('mujhe login nahi ho raha', 'muje login nhi ho rha') > 0.6);
});

test('language is detected', () => {
  assert.equal(T.detectLang('Agent free me milega kya sir?'), 'hinglish');
  assert.equal(T.detectLang('When will I receive the recording of the session?'), 'english');
  assert.equal(T.detectLang('मुझे बोनस कब मिलेगा?'), 'hindi');
  assert.equal(T.detectLang('refund chahiye'), 'hinglish');
});

test('Devanagari becomes readable Latin', () => {
  assert.equal(T.toLatin('करना'), 'karna');
  assert.equal(T.toLatin('सर'), 'sar');
  assert.equal(T.toLatin('वेबिनार'), 'webinar');
  assert.equal(T.toLatin('२५'), '25');
});

const VTT = `WEBVTT

1
00:00:03.210 --> 00:00:06.900
Saurabh Bhatnagar: Welcome everyone, aaj ka session

2
00:00:07.000 --> 00:00:12.000
Saurabh Bhatnagar: bahut special hai. Jo log attend kar rahe hain

3
01:12:40.000 --> 01:12:46.500
Saurabh Bhatnagar: unko studio 6 months ke liye free milega, call me on 98765 43210.

4
01:12:47.000 --> 01:12:49.000
<v Rohit K>Sir audio is clear
`;
test('Zoom captions are read, with speakers, times and no phone numbers', () => {
  const cues = V.parseVtt(VTT);
  assert.equal(cues.length, 4);
  assert.equal(cues[0].who, 'Saurabh Bhatnagar');
  assert.equal(cues[0].t0, 3.21);
  assert.equal(cues[2].t0, 4360);
  assert.ok(cues[2].text.includes('[number removed]') && cues[2].text.includes('6 months'));
  assert.equal(cues[3].who, 'Rohit K');
  const p = V.passages(cues);
  assert.equal(p.length, 2);
  assert.equal(p[1].t0, 4360);
});
test('captions without cue numbers or hours are read too', () => {
  const cues = V.parseVtt('WEBVTT\n\n00:01.000 --> 00:03.000\nhello ji\n\n00:04.000 --> 00:05.000\nsecond line\nsame cue\n');
  assert.deepEqual(cues.map((c) => c.text), ['hello ji', 'second line same cue']);
  const txt = V.parsePlainTranscript('[00:12] Namaste doston\n[01:02:03] Offer aaj raat tak hai\nbas yahi');
  assert.equal(txt[1].t0, 3723);
  assert.ok(txt[1].text.endsWith('bas yahi'));
});

test('every Zoom chat layout is read', () => {
  const cloud = V.parseChat('00:03:05\tSaurabh Bhatnagar:\tBonus link: https://sb.flexifunnels.com/bonus-kit.\n00:03:09\tPriya S:\tyes\n00:04:10\tAmit:\tAgent ka access kitne din milega?\n');
  assert.equal(cloud.length, 3);
  const { host, asked } = V.splitChat(cloud);
  assert.deepEqual(host[0].links, ['https://sb.flexifunnels.com/bonus-kit']);
  assert.equal(asked.length, 1);
  assert.ok(!JSON.stringify(asked).includes('Amit'), 'no attendee names');
  const saved = V.parseChat('19:42:10 From Saurabh Bhatnagar to Everyone:\n\tType YES\n\tif you can hear me\n19:43:10 From Neha to Hosts and panelists:\n\tReplying to "Type YES"\n\t\n\tmera number 9876543210 hai, refund milega?\n');
  assert.equal(saved.length, 2);
  assert.equal(saved[0].text, 'Type YES\nif you can hear me');
  assert.equal(saved[1].text, 'mera number [number removed] hai, refund milega?');
  assert.equal(saved[1].t, 60);
  const old = V.parseChat('16:02:01\t From  Saurabh Bhatnagar : Hello all');
  assert.equal(old[0].text, 'Hello all');
});
test('engagement replies are not questions', () => {
  for (const t of ['yes', '1', 'Delhi', 'ok sir', 'thank you sir', '👍👍', 'हाँ', 'audible']) assert.ok(!V.isQuestion(t), t);
  for (const t of ['recording milegi?', 'price kya hai', 'मुझे लिंक नहीं मिला, कैसे मिलेगा', 'cant join']) assert.ok(V.isQuestion(t), t);
});
test('prices and ordinary numbers survive the privacy filter', () => {
  assert.equal(V.redact('₹1,50,000 worth, 23,000+ users, 2026-12-31, call +91 98765-43210, mail a.b@gmail.com'),
    '₹1,50,000 worth, 23,000+ users, 2026-12-31, call [number removed], mail [email removed]');
  assert.ok(V.redact('help@flexifunnels.com').includes('help@'));
});
