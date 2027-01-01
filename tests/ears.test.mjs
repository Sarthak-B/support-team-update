import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { needsEars, realSpeech, soundFiles } from '../agent/ears.mjs';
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

test('the agent listens to the recording itself, across two runs, and never twice to the same one', { timeout: 180000 }, async (t) => {
  const w = await world(); const seen = []; let tired = true; let heard = 0;
  const sound = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sound-')), 'a.m4a');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1290', '-c:a', 'aac', '-b:a', '24k', sound]);
  const stamp = (i) => `00:${String(i).padStart(2, '0')}:00.000`; const lines = GARBLED.match(/.{1,110}(\s|$)/g).slice(0, 20);
  const VTT = `WEBVTT\n\n${lines.map((l, i) => `${i + 1}\n${stamp(i)} --> 00:${String(i).padStart(2, '0')}:50.000\nSaurabh Bhatnagar: ${l}${i} ${l.split(' ').reverse().join(' ')}\n`).join('\n')}`;
  const day = (d) => `${new Date(Date.now() - d * 86400000).toISOString().slice(0, 19)}Z`; let meetings = [];
  const rec = (uuid, d, topic) => ({ uuid, id: 9, topic, type: 5, start_time: day(d), duration: 22, recording_files: [{ file_type: 'TRANSCRIPT', status: 'completed', download_url: `${z.url}/dl/vtt`, recording_start: day(d) }, { file_type: 'M4A', file_size: 9, status: 'completed', download_url: `${z.url}/dl/m4a`, recording_start: day(d) }] });
  const SAID = ['नमस्ते दोस्तों, लॉन्च लैब में आपका स्वागत है।', 'जो लोग आज लाइव अटेंड कर रहे हैं उनको स्टूडियो छह महीने फ्री मिलेगा।', 'स्टोरेज का पैसा अलग से देना होगा।'];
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
  await w.put('campaign', 'c1', { id: 'c1', name: 'Launch Lab', created_at: day(3), by: 'Priya' });
  meetings = [rec('one', 2, 'Launch Lab')];
  const a = await w.run('watch', {}, env); assert.equal(a.code, 0, a.log);
  let k = Object.values(await w.all('script'))[0];
  assert.deepEqual([k.ears.upTo, k.ears.left, k.unclear], [600, true, true], a.log); assert.match(k.passages[0].text, /नमस्ते/); assert.ok(k.passages.some((p) => p.t0 >= 600 && /uncle studio/.test(p.text)), 'Zoom’s words stand in for the rest');
  tired = false;
  const b = await w.run('watch', {}, env); assert.equal(b.code, 0, b.log);
  k = Object.values(await w.all('script'))[0];
  assert.equal(k.source, 'recording'); assert.equal(k.ears.left, false); assert.equal(k.unclear, false); assert.equal(k.zoom_words, undefined); assert.equal(k.passages.map((p) => p.text).join(' '), SAID.join(' ')); assert.equal(k.passages[1].t0, 630, 'the clock runs on');
  const h = Object.values(await w.all('heard'))[0]; assert.ok(h.points.some((p) => /छह महीने फ्री/.test(p.text)), 'the points come from what was really said');
  assert.equal(Object.values(await w.all('update')).filter((u) => /Went through/.test(u.text)).length, 1, 'the team is told once, when it is complete');
  const before = seen.filter((u) => u === '/dl/m4a').length;
  meetings = [rec('two', 0.6, 'Launch Lab again'), ...meetings];
  const c = await w.run('watch', {}, env); assert.equal(c.code, 0, c.log);
  assert.equal(seen.filter((u) => u === '/dl/m4a').length, before, 'a repeat of the same recording isn’t downloaded again');
  const all = Object.values(await w.all('script')); assert.equal(all.length, 2); assert.ok(all.every((x) => x.source === 'recording'));
  assert.ok(!/नमस्ते|studio|Launch/i.test(a.log + b.log + c.log), 'nothing that was said is in the public log');
});
