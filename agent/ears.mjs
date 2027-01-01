// Listens to a recording when Zoom's captions can't follow Hindi: Groq's free Whisper writes down what was said.
// The sound only ever sits on the computer running this job, and is deleted when the job ends.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { GROQ_URL, waitFrom } from '../core/groq.mjs';
import { redact } from '../core/captions.mjs';
import { hindiShare, squash } from '../core/text.mjs';
import { when } from '../core/records.mjs';

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PIECE = 600; // ten minutes of sound per request, about 2 MB
const MODELS = ['whisper-large-v3', 'whisper-large-v3-turbo']; // each has its own free limit: 2 hours of sound an hour, 8 a day
export const AT_ONCE = 4.2 * 3600; // what one run can expect to get through

export const canListen = () => process.env.CAN_LISTEN === 'true' || !!(process.env.GROQ_API_KEY || '').trim();

// Sir mixes Hindi and English. Captions with hardly any Hindi in them were written by an English-only ear.
export function needsEars(cues, mode = 'auto', minutes = 0) {
  if (mode === 'never') return false;
  if (mode === 'always') return true;
  const text = cues.map((c) => c.text).join(' ');
  return text.length < Math.max(200, minutes * 60) || hindiShare(text) < 0.12;
}

// The sound of a recording: the audio-only file if Zoom made one, else the smallest video. Paused recordings have parts.
export function soundFiles(m) {
  const files = (m.recording_files || []).filter((f) => f.download_url && (!f.status || f.status === 'completed'));
  const t0 = Math.min(...files.map((f) => when(f.recording_start)).filter(Boolean), when(m.start_time) || Infinity);
  const parts = new Map();
  for (const f of files.filter((x) => x.file_type === 'M4A' || x.file_type === 'MP4')) {
    const k = f.recording_start || ''; const best = parts.get(k); const rank = (x) => (x.file_type === 'M4A' ? 0 : 1e13) + (x.file_size || 1e12);
    if (!best || rank(f) < rank(best)) parts.set(k, f);
  }
  return [...parts.values()].map((f) => ({ url: f.download_url, size: f.file_size || 0, at: Math.max(0, ((when(f.recording_start) || t0) - t0) / 1000) })).sort((a, b) => a.at - b.at);
}

async function ffmpegReady() {
  const have = () => run('ffmpeg', ['-version']).then(() => true, () => false);
  if (await have()) return true;
  if (!process.env.GITHUB_ACTIONS) return false;
  await run('sudo', ['sh', '-c', 'apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ffmpeg'], { timeout: 300000, maxBuffer: 1 << 24 }).catch(() => {});
  return have();
}

// Downloads the sound and cuts it into small pieces. `from` skips what was heard in an earlier run.
export async function collectSound(m, token, dir, from = 0) {
  const files = soundFiles(m);
  if (!files.length || files.some((f) => f.size > 4e9) || !(await ffmpegReady())) return [];
  fs.mkdirSync(dir, { recursive: true }); const out = [];
  for (const [i, f] of files.entries()) {
    const whole = path.join(dir, `part${i}`);
    const res = await fetch(f.url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'follow' });
    if (!res.ok || /text\/html/i.test(res.headers.get('content-type') || '')) throw Object.assign(new Error('The sound didn’t download from Zoom.'), { expected: true, kind: 'zoom-down', hint: 'The agent tries again by itself.' });
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(whole));
    await run('ffmpeg', ['-v', 'error', '-y', '-i', whole, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '24k', '-f', 'segment', '-segment_time', String(PIECE), '-reset_timestamps', '1', path.join(dir, `p${i}-%04d.ogg`)], { timeout: 20 * 60000, maxBuffer: 1 << 24 });
    fs.rmSync(whole, { force: true });
    fs.readdirSync(dir).filter((n) => n.startsWith(`p${i}-`)).sort().forEach((n, k) => { const t0 = f.at + k * PIECE; if (t0 + PIECE > from + 1) out.push({ file: path.join(dir, n), t0 }); else fs.rmSync(path.join(dir, n)); });
  }
  return out;
}

// Whisper fills silence and music with invented or repeated lines. Those go.
export function realSpeech(segments) {
  const out = [];
  for (const s of segments || []) {
    const text = squash(s.text); if (!text) continue;
    if ((s.no_speech_prob > 0.6 && s.avg_logprob < -0.7) || s.compression_ratio > 2.8) continue;
    if (out.length > 1 && out.at(-1).text === text && out.at(-2).text === text) continue;
    out.push({ t0: s.start, t1: s.end, text });
  }
  return out;
}

const tired = new Map();
async function write(piece, { key, prompt, log }) {
  for (const model of MODELS) {
    for (let i = 0; i < 4 && (tired.get(model) || 0) < Date.now(); i++) {
      const form = new FormData();
      form.append('file', new Blob([fs.readFileSync(piece.file)], { type: 'audio/ogg' }), 'sound.ogg');
      for (const [k, v] of Object.entries({ model, language: 'hi', response_format: 'verbose_json', temperature: '0', prompt })) form.append(k, v);
      const res = await fetch(`${GROQ_URL}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form }).catch(() => null);
      const text = res ? await res.text() : '';
      if (res?.ok) { const j = JSON.parse(text); return realSpeech(j.segments?.length ? j.segments : [{ start: 0, end: j.duration || PIECE, text: j.text }]); }
      if (res?.status === 429) {
        const wait = Math.max((+res.headers.get('retry-after') || 0) * 1000, waitFrom(text) || 0) || 60000;
        if (wait <= 40000) { await sleep(wait + 500); continue; }
        tired.set(model, Date.now() + wait); log('Groq’s hourly limit for listening is reached'); break;
      }
      if (res && res.status < 500) { log(`Groq refused the sound (${res.status})`); break; }
      await sleep(2000 * (i + 1));
    }
  }
  return null;
}

// Writes down piece after piece. Stops at the limit and says how far it got, so the next run can go on from there.
export async function listen(pieces, { key = (process.env.GROQ_API_KEY || '').trim(), names = [], log = () => {} } = {}) {
  const cues = []; let upTo = pieces[0]?.t0 || 0;
  const prompt = `FlexiFunnels का वेबिनार, सौरभ भटनागर के साथ। फनल, बोनस, ऑफर, एजेंट, क्रेडिट, रीप्ले, लिंक, चैट। ${names.join(', ')}`.slice(0, 380);
  for (const p of pieces) {
    const got = key ? await write(p, { key, prompt, log }) : null;
    if (!got) return { cues, upTo, left: true };
    cues.push(...got.map((c) => ({ t0: c.t0 + p.t0, t1: c.t1 + p.t0, who: '', text: redact(c.text) })));
    upTo = p.t0 + PIECE; fs.rmSync(p.file, { force: true });
  }
  return { cues, upTo, left: false };
}
