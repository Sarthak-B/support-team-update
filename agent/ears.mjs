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
export const PIECE = 600; // ten minutes of sound per request, about 2 MB
const MODELS = ['whisper-large-v3', 'whisper-large-v3-turbo']; // each has its own free limit: half an hour of sound an hour, two hours a day
export const ROOM = { free: 7, paid: 25 }; // pieces one run can expect to get through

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
  return [...parts.values()].map((f) => ({ url: f.download_url, size: f.file_size || 0, at: Math.max(0, ((when(f.recording_start) || t0) - t0) / 1000), secs: Math.max(0, (when(f.recording_end) - when(f.recording_start)) / 1000) || 0 })).sort((a, b) => a.at - b.at);
}

// A recording in pieces of ten minutes: which file, where in it, and when that was on the clock of the session
export function piecesOf(m) {
  return soundFiles(m).flatMap((f, i, all) => {
    const secs = f.secs || ((all[i + 1]?.at || (m.duration || 0) * 60) - f.at); const n = Math.max(1, Math.round(secs / PIECE + 0.35));
    return Array.from({ length: n }, (_, k) => ({ i, k, t0: f.at + k * PIECE, last: k === n - 1 }));
  });
}

// How much a piece matters to support. Zoom's English captions lose the Hindi but keep the English words of an
// offer, and the team posts its links while Sir makes it. Offers also come late in a webinar.
const OFFER = /\b(free|bonus(es)?|offers?|pric(e|es|ing)|discount|coupon|code|rupees?|rs|thousand|lakhs?|hundred|pay|payment|buy|purchase|join(ing)?|enrol\w*|regist\w*|links?|access|months?|years?|lifetime|refund|guarantee|money|deadline|tonight|midnight|tomorrow|limited|seats?|eligib\w*|certificate|upgrade|plans?|credits?|tokens?|emi|gst|support|whatsapp|group|community|replay|recording)\b|[₹$%]|\d{3,}/gi;
export function weigh(script, { t0 }, end = 0) {
  const here = (t) => t >= t0 && t < t0 + PIECE; const sum = (xs, f) => (xs || []).reduce((n, x) => n + f(x), 0);
  const words = sum(script.passages, (p) => (here(p.t0) ? (p.text.match(OFFER) || []).length : 0));
  const chat = sum(script.host, (m) => (here(m.t) ? 1 + 4 * (m.links?.length || 0) : 0)) + sum(script.asked, (m) => (here(m.t) ? 0.2 : 0));
  return (1 + words + chat) * (end && t0 > end * 0.45 ? 1.3 : 1);
}

// Which pieces get their turn in this run. Every recording has its three most important ones heard first, the newest
// recording before the older ones; then three more of each; then the rest. So the offers of all of them are known early.
export function plan(queue, room) {
  const round = (n) => (n < 3 ? 0 : n < 6 ? 1 : 2);
  return queue.flatMap((q) => {
    const end = Math.max(0, ...q.pieces.map((p) => p.t0)); const left = q.pieces.filter((p) => !q.heard(p.t0)).map((p) => ({ p, w: weigh(q.script, p, end) })).sort((a, b) => b.w - a.w || a.p.t0 - b.p.t0);
    return left.map(({ p }, n) => ({ q, p, n: n + q.pieces.length - left.length }));
  }).sort((a, b) => round(a.n) - round(b.n) || when(b.q.start) - when(a.q.start) || a.n - b.n).slice(0, room);
}

export async function ffmpegReady() {
  const have = () => run('ffmpeg', ['-version']).then(() => true, () => false);
  if (await have()) return true;
  if (!process.env.GITHUB_ACTIONS) return false;
  await run('sudo', ['sh', '-c', 'apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ffmpeg'], { timeout: 300000, maxBuffer: 1 << 24 }).catch(() => {});
  return have();
}

// Downloads the sound and cuts the wanted pieces out of it
export async function collectSound(m, token, dir, want) {
  const files = soundFiles(m);
  if (!want.length || files.some((f) => f.size > 4e9)) return [];
  fs.mkdirSync(dir, { recursive: true }); const out = [];
  for (const i of [...new Set(want.map((p) => p.i))]) {
    const whole = path.join(dir, `part${i}`);
    const res = await fetch(files[i].url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'follow' });
    if (!res.ok || /text\/html/i.test(res.headers.get('content-type') || '')) throw Object.assign(new Error('The sound didn’t download from Zoom.'), { expected: true, kind: 'zoom-down', hint: 'The agent tries again by itself.' });
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(whole));
    for (const p of want.filter((x) => x.i === i)) {
      const file = path.join(dir, `p${i}-${p.k}.ogg`); // the last one runs on to the end, in case Zoom's length was a little short
      await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(p.k * PIECE), '-t', String(p.last ? PIECE * 1.5 : PIECE), '-i', whole, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '24k', file], { timeout: 10 * 60000, maxBuffer: 1 << 24 }).catch(() => {});
      out.push({ file: fs.existsSync(file) && fs.statSync(file).size > 1500 ? file : '', t0: p.t0 }); // no file: the recording ended before this
    }
    fs.rmSync(whole, { force: true });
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
  let refused = false;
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
      if (res && res.status < 500) { log(`Groq refused the sound (${res.status})`); if (res.status !== 401 && res.status !== 403) refused = true; break; }
      await sleep(2000 * (i + 1));
    }
  }
  return refused ? 'refused' : null;
}

// Writes down piece after piece, in the order given. Stops at the limit and says until when; a later run takes what is left.
export async function listen(pieces, { key = (process.env.GROQ_API_KEY || '').trim(), log = () => {} } = {}) {
  const done = [];
  for (const p of pieces) {
    const prompt = `FlexiFunnels का वेबिनार, सौरभ भटनागर के साथ। फनल, बोनस, ऑफर, एजेंट, क्रेडिट, रीप्ले, लिंक, चैट। ${(p.names || []).join(', ')}`.slice(0, 380);
    const got = !p.file ? [] : key ? await write(p, { key, prompt, log }) : null;
    if (!got) return { done, tired: true, until: Math.min(...MODELS.map((m) => tired.get(m) || 0)) };
    if (got === 'refused') { done.push({ ...p, cues: [], refused: true }); continue; } // Groq can't use it: Zoom's words stay, and it isn't sent again and again
    done.push({ ...p, cues: got.map((c) => ({ t0: c.t0 + p.t0, t1: c.t1 + p.t0, who: '', text: redact(c.text) })) });
    if (p.file) fs.rmSync(p.file, { force: true });
  }
  return { done, tired: false };
}
