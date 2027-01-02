import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { needsEars, piecesOf, plan, realSpeech, soundFiles, weigh } from '../agent/ears.mjs';
import { hindiShare } from '../core/text.mjs';
import { captionsPending } from '../agent/zoom.mjs';
import { CLAUDE, serve, world } from './world.mjs';

const cue = (text) => [{ t0: 0, t1: 5, text }];
// what an English-only ear makes of Hindi speech
const GARBLED = 'So welcome everyone to the launch lab, the joe log arch live a 10 car rahe hey uncle studio cheh my knee free milli gah, lake in storage car pay saw could then a hoe guh. Are you excited, please type yes in the chat box, very good, very good. '.repeat(9);

test('captions that couldn’t follow the Hindi are spotted', () => {
  assert.ok(needsEars(cue(GARBLED)), `English ear, share ${hindiShare(GARBLED)}`);
  assert.ok(!needsEars(cue('जो लोग आज लाइव अटेंड कर रहे हैं उनको स्टूडियो छह महीने फ्री मिलेगा, storage extra hai. '.repeat(20))), 'Hindi captions are fine');
  assert.ok(!needsEars(cue('jo log aaj live attend kar rahe hain unko studio 6 months free milega lekin storage ka paisa dena hoga. '.repeat(20))), 'Hinglish captions are fine');
  assert.ok(needsEars([], 'auto', 60), 'no captions at all'); assert.ok(!needsEars([], 'never', 60)); assert.ok(needsEars(cue('ठीक है '.repeat(900)), 'always'));
});
test('the audio-only file is used, part by part; silence and echoes are dropped', () => {
  const t = (m) => new Date(Date.parse('2027-01-02T14:00:00Z') + m * 60000).toISOString();
  const files = soundFiles({ start_time: t(0), recording_files: [
    { file_type: 'MP4', file_size: 9e8, recording_start: t(1), download_url: 'v1' }, { file_type: 'M4A', file_size: 9e7, recording_start: t(1), download_url: 'a1' },
    { file_type: 'MP4', file_size: 5e8, recording_start: t(91), download_url: 'big' }, { file_type: 'MP4', file_size: 2e8, recording_start: t(91), download_url: 'small' }, { file_type: 'M4A', status: 'processing', recording_start: t(200), download_url: 'later' }] });
  assert.deepEqual(files.map((f) => [f.url, f.at]), [['a1', 60], ['small', 5460]]);
  const s = (text, more = {}) => ({ start: 0, end: 5, text, no_speech_prob: 0.1, avg_logprob: -0.2, compression_ratio: 1.4, ...more });
  assert.deepEqual(realSpeech([s('नमस्ते'), s('धन्यवाद', { no_speech_prob: 0.9, avg_logprob: -1 }), s('चैट'), s('चैट'), s('चैट'), s('हा हा हा हा', { compression_ratio: 4 })]).map((x) => x.text), ['नमस्ते', 'चैट', 'चैट']);
  const ago = (h) => new Date(Date.now() - h * 3600000).toISOString(); const m = (h, f) => ({ start_time: ago(h), duration: 60, recording_files: f.map((file_type) => ({ file_type, status: 'completed' })) });
  assert.equal(captionsPending(m(3, ['M4A']), true), true); assert.equal(captionsPending(m(9, ['M4A']), true), false); assert.equal(captionsPending(m(9, ['M4A'])), true); assert.equal(captionsPending(m(3, ['TRANSCRIPT'])), false);
});

test('the ten minutes with the offer are listened to first, and every recording gets its turn early', () => {
  const at = (h) => new Date(Date.parse('2027-01-02T14:00:00Z') - h * 3600000).toISOString();
  const m = { start_time: at(0), duration: 121, recording_files: [{ file_type: 'M4A', recording_start: at(0), recording_end: at(-121 / 60), download_url: 'a' }] };
  const pieces = piecesOf(m); assert.deepEqual(pieces.map((p) => p.t0), Array.from({ length: 12 }, (_, i) => i * 600), 'the last minute belongs to the piece before'); assert.ok(pieces.at(-1).last);
  assert.deepEqual(piecesOf({ ...m, duration: 30, recording_files: [{ file_type: 'M4A', recording_start: at(0), recording_end: at(-0.2), download_url: 'a' }, { file_type: 'M4A', recording_start: at(-0.3), recording_end: at(-0.6), download_url: 'b' }] }).map((p) => [p.i, p.t0]), [[0, 0], [0, 600], [1, 1080], [1, 1680]], 'a paused recording keeps its clock');
  const script = { passages: [{ t0: 30, text: 'welcome welcome' }, { t0: 2500, text: 'free free' }, { t0: 5500, text: 'the joe log get six months free bonus price four thousand 4999 rupees link' }], host: [{ t: 6700, text: 'form', links: ['https://x.test'] }], asked: [] };
  const order = plan([{ start: at(0), script, pieces, heard: () => false }], 3).map((c) => c.p.t0); assert.deepEqual(order, [5400, 6600, 2400]);
  assert.ok(weigh(script, { t0: 5400 }) > weigh(script, { t0: 0 }) * 5);
  const q = (h, name, had = 0) => ({ name, start: at(h), script: { passages: [], host: [] }, pieces: pieces.slice(0, 8), heard: (t0) => t0 < had * 600 });
  const turns = plan([q(50, 'old'), q(1, 'new'), q(20, 'mid', 2)], 25).map((c) => c.q.name);
  assert.deepEqual([turns.slice(0, 7).join(' '), turns.slice(7, 16).join(' '), turns.length], ['new new new mid old old old', 'new new new mid mid mid old old old', 22], 'three of each first, the newest before the older ones');
});

test('the agent listens to the recording itself, across two runs, and never twice to the same one', { timeout: 180000 }, async (t) => {
  const w = await world(); const seen = []; let tired = true; let heard = 0; const asked = path.join(w.dir, 'asked.log'); fs.writeFileSync(asked, '');
  const sound = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sound-')), 'a.m4a');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1290', '-c:a', 'aac', '-b:a', '24k', sound]);
  const stamp = (i) => `00:${String(i).padStart(2, '0')}:00.000`; const lines = GARBLED.match(/.{1,110}(\s|$)/g).slice(0, 20); const HELLO = 'so welcome everyone, are you excited, please type yes in the chat box, very good';
  const VTT = `WEBVTT\n\n${lines.map((l, i) => `${i + 1}\n${stamp(i)} --> 00:${String(i).padStart(2, '0')}:50.000\nSaurabh Bhatnagar: ${i < 10 ? `${HELLO} ${i}` : `${l}${i} ${l.split(' ').reverse().join(' ')}`}\n`).join('\n')}`;
  const day = (d) => `${new Date(Date.now() - d * 86400000).toISOString().slice(0, 19)}Z`; let meetings = [];
  const rec = (uuid, d, topic) => ({ uuid, id: 9, topic, type: 5, start_time: day(d), duration: 22, recording_files: [{ file_type: 'TRANSCRIPT', status: 'completed', download_url: `${z.url}/dl/vtt`, recording_start: day(d) }, { file_type: 'M4A', file_size: 9, status: 'completed', download_url: `${z.url}/dl/m4a`, recording_start: day(d) }] });
  const SAID = ['जो लोग आज लाइव अटेंड कर रहे हैं उनको स्टूडियो छह महीने फ्री मिलेगा।', 'स्टोरेज का पैसा अलग से देना होगा, storage extra hai।', 'नमस्ते दोस्तों, लॉन्च लैब में आपका स्वागत है।'];
  const z = await serve((q, r) => {
    seen.push(q.url); const send = (o, s = 200) => { r.statusCode = s; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
    if (q.url.startsWith('/oauth')) return send({ access_token: 'tok' });
    if (q.url.startsWith('/v2/users?')) return send({ users: [{ email: 'host@example.com' }] });
    if (q.url.startsWith('/v2/users/')) return send({ meetings });
    if (q.url === '/dl/vtt') return r.end(VTT); if (q.url === '/dl/m4a') { r.setHeader('content-type', 'audio/mp4'); return r.end(fs.readFileSync(sound)); }
    if (q.url === '/groq/audio/transcriptions') {
      const parts = []; q.on('data', (d) => parts.push(d)).on('end', () => {
        const body = Buffer.concat(parts).toString('latin1'); assert.match(body, /name="language"\r\n\r\nhi/); assert.match(body, /OggS/); assert.match(body, /verbose_json/);
        if (tired && heard >= 1) return send({ error: { message: 'Rate limit reached on audio seconds. Please try again in 41m12s.' } }, 429);
        return send({ duration: 600, segments: [{ start: 30, end: 40, text: SAID[heard++], no_speech_prob: 0.1, avg_logprob: -0.2, compression_ratio: 1.2 }] });
      }); return undefined;
    }
    return send({}, 404);
  });
  t.after(() => z.close());
  const env = { ...CLAUDE, GROQ_API_KEY: 'k', GROQ_URL: `${z.url}/groq`, ZOOM_ACCOUNT_ID: 'a', ZOOM_CLIENT_ID: 'id', ZOOM_CLIENT_SECRET: 's', ZOOM_AUTH_URL: `${z.url}/oauth`, ZOOM_API_URL: `${z.url}/v2` };
  const one = async (col) => Object.values(await w.all(col))[0]; const news = async () => Object.values(await w.all('update')).filter((u) => u.session).map((u) => u.text);
  await w.put('campaign', 'c1', { id: 'c1', name: 'Launch Lab', created_at: day(3), by: 'Priya' });
  meetings = [rec('one', 2, 'Launch Lab')];
  const a = await w.run('watch', {}, env); assert.equal(a.code, 0, a.log);
  let k = await one('script'); assert.deepEqual([k.ears.all, k.ears.heard, k.ears.left, k.unclear], [[0, 600, 1200], [600], true, true], a.log);
  assert.deepEqual(k.passages.filter((p) => p.rec).map((p) => [p.t0, p.text]), [[630, SAID[0]]], 'the offer was heard first'); assert.ok(k.passages.some((p) => p.t0 < 600 && /welcome everyone/.test(p.text)), 'Zoom’s words stand in for the rest'); assert.ok(!k.passages.some((p) => !p.rec && p.t0 >= 600 && p.t0 < 1200));
  let h = await one('heard'); assert.deepEqual([h.read, h.points.length], [[600], 1]); assert.match(h.points[0].text, /छह महीने फ्री/, 'support knows the offer after the first run'); assert.match((await news())[0], /^Listened to 10 minutes of “Launch Lab” of \d+ \w+ so far, the most important ones first: 1 thing/);
  const note = (await w.all('job')).watch; assert.deepEqual([note.result.sound.minutes, note.result.sound.slow], [10, true]); assert.ok(Math.abs(Date.parse(note.result.sound.until) - Date.now() - 41.2 * 60000) < 90000, 'it knows when Groq opens again');
  tired = false; const once = seen.filter((u) => u === '/dl/m4a').length; const soon = await w.run('watch', {}, env); assert.equal(soon.code, 0, soon.log); assert.equal(seen.filter((u) => u === '/dl/m4a').length, once, 'nothing is downloaded before that');
  const open = async () => { const j = (await w.all('job')).watch; await w.put('job', 'watch', { ...j, result: { ...j.result, sound: { ...j.result.sound, until: day(0.1) } } }); }; await open();
  const b = await w.run('watch', {}, env); assert.equal(b.code, 0, b.log);
  k = await one('script'); assert.deepEqual([k.source, k.ears.left, k.unclear, k.ears.heard], ['recording', false, false, [0, 600, 1200]]); assert.deepEqual(k.passages.map((p) => [p.id, p.t0, p.text]), [[0, 30, SAID[2]], [1, 630, SAID[0]], [2, 1230, SAID[1]]], 'in the order it was said, on one clock');
  h = await one('heard'); assert.deepEqual([h.read, h.points.length], [[0, 600, 1200], 2]); assert.match((await news()).join(), /^Went through “Launch Lab” of \d+ \w+: 2 things support should know\.$/, 'one line, renewed when it is complete');
  const times = (x) => fs.readFileSync(asked, 'utf8').split('\n').filter((l) => l.includes('Captions\\n') && l.includes(x)).length; assert.deepEqual(SAID.map(times), [1, 1, 1], 'nothing is read twice');
  const before = seen.filter((u) => u === '/dl/m4a').length;
  meetings = [rec('two', 0.6, 'Launch Lab again'), ...meetings];
  const c = await w.run('watch', {}, env); assert.equal(c.code, 0, c.log);
  assert.equal(seen.filter((u) => u === '/dl/m4a').length, before, 'a repeat of the same recording isn’t downloaded again');
  const all = Object.values(await w.all('script')); assert.equal(all.length, 2); assert.ok(all.every((x) => x.source === 'recording'));
  assert.ok(!/नमस्ते|studio|Launch/i.test(a.log + b.log + c.log), 'nothing that was said is in the public log');
  // gone through again on request: everything is read once more
  await w.run('session', { id: k.id }, env); assert.deepEqual(SAID.map(times), [2, 2, 2]);

  // a session the first version had begun from the start: it goes on with the rest, and keeps what was known
  const sid = 'old'; meetings = [rec('three', 1, 'Older Lab')]; heard = 2;
  await w.put('session', sid, { id: sid, campaign: '', title: 'Older Lab', start: day(1), minutes: 22, status: 'done', zoom: { uuid: 'three' }, has: { captions: true } });
  await w.put('script', sid, { id: sid, source: 'transcript', unclear: true, host: [], asked: [], passages: [{ id: 0, t0: 30, t1: 40, text: 'पहले दस मिनट।' }, { id: 1, t0: 700, t1: 760, text: 'uncle studio free' }], zoom_words: [{ id: 0, t0: 30, t1: 40, text: 'x' }], ears: { upTo: 600, left: true, part: true, since: day(0.5) } });
  await w.put('heard', sid, { id: sid, ai: 'Groq', about: ['hello'], points: [{ t: 35, k: 'offer', text: 'Known from before.', sure: true }, { t: 710, k: 'offer', text: 'A guess from Zoom’s words.', sure: true }], links: [], asked: [] });
  SAID.push('आखिरी हिस्सा, bonus kit free।'); const d = await w.run('watch', {}, env); assert.equal(d.code, 0, d.log);
  const mine = (await w.all('script'))[sid]; assert.deepEqual([mine.ears.heard, mine.ears.first, mine.ears.upTo, mine.ears.left, mine.zoom_words], [[0, 600, 1200], [0], undefined, false, undefined]); assert.equal(mine.passages[0].text, 'पहले दस मिनट।');
  // a recording that can't be downloaded gives up its turn after three tries
  meetings = [{ ...rec('four', 0.9, 'Lost Lab'), recording_files: [{ file_type: 'M4A', status: 'completed', download_url: `${z.url}/dl/gone`, recording_start: day(0.9) }] }]; const lost = async () => Object.values(await w.all('script')).find((x) => x.ears && !x.passages.length);
  for (const left of [true, true, true, false]) { const r = await w.run('watch', {}, env); assert.equal(r.code, 0, r.log); assert.equal((await lost()).ears.left, left, r.log); }
  const known = (await w.all('heard'))[sid].points.map((p) => p.text); assert.ok(known.includes('Known from before.')); assert.ok(!known.some((x) => /A guess/.test(x)), 'guesses give way to what was really said'); assert.ok(known.some((x) => /bonus kit/.test(x)));
});
