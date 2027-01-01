// Reads the two files Zoom gives with every recording: the closed captions (.vtt) and the chat (.txt).
// Phone numbers and emails are removed before anything is stored or sent to an AI.
import { squash } from './text.mjs';

const toSec = (t) => {
  const p = String(t).trim().replace(',', '.').split(':').map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : Number(t) || 0;
};

const PHONE = /(?<![\w₹$.,])\+?\d(?:[\s().-]?\d){9,13}(?![\w%])/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
export function redact(text) {
  return String(text || '')
    .replace(EMAIL, (m) => (/@(flexifunnels|saurabhbhatnagar)\.com$/i.test(m) ? m : '[email removed]'))
    .replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 10 ? '[number removed]' : m));
}

// ---------------------------------------------------------------- closed captions
// Zoom writes the speaker as "Name: words" inside the cue, or in a <v Name> tag.
export function parseVtt(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues = [];
  const re = /(?:^|\n)(?:[^\n]*\n)?[ \t]*((?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3})[ \t]*-->[ \t]*((?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3})[^\n]*\n([\s\S]*?)(?=\n[ \t]*\n|\n[^\n]*\n[ \t]*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}[ \t]*-->|$)/g;
  let m;
  while ((m = re.exec(text))) {
    let body = m[3].replace(/\n/g, ' ');
    let who = '';
    const v = body.match(/<v(?:\.[^ >]*)?\s+([^>]+)>/i);
    if (v) who = v[1].trim();
    body = squash(body.replace(/<[^>]+>/g, ''));
    if (!who) {
      const s = body.match(/^([^:]{2,48}):\s+(\S[\s\S]*)$/);
      if (s && !/^(https?|note|step|point|day)$/i.test(s[1]) && s[1].split(' ').length <= 6) { who = s[1].trim(); body = s[2]; }
    }
    if (body) cues.push({ t0: toSec(m[1]), t1: toSec(m[2]), who, text: redact(body) });
    re.lastIndex = m.index + m[0].length;
  }
  return cues;
}

// Plain transcripts (pasted, or .txt with times like "[12:04] words" / "12:04 words") still get times.
export function parsePlainTranscript(raw) {
  const cues = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    const m = line.match(/^\s*[[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})(?:\s*[-–]\s*[\d:]+)?[\])]?\s*[-–:]?\s*(.*)$/);
    if (m && m[2].trim()) cues.push({ t0: toSec(m[1]), t1: toSec(m[1]) + 5, who: '', text: redact(squash(m[2])) });
    else if (line.trim() && cues.length) cues[cues.length - 1].text += ' ' + redact(squash(line));
    else if (line.trim()) cues.push({ t0: 0, t1: 5, who: '', text: redact(squash(line)) });
  }
  return cues;
}

// ---------------------------------------------------------------- chat
// Cloud recordings:  "00:12:41<tab>Name:<tab>message"
// Saved by the host: "19:42:10 From Name to Everyone:" + message on the same or the next lines
// Older clients:     "19:42:10<tab> From  Name : message"
export function parseChat(raw) {
  const out = [];
  let cur = null;
  const push = () => { if (cur && cur.text.trim()) { cur.text = squash(cur.text); out.push(cur); } cur = null; };
  for (const line of String(raw || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    let m = line.match(/^\s*(\d{1,2}:\d{2}:\d{2})\s+From\s+(.+?)\s+to\s+(.+?)\s*:\s*(.*)$/i);
    if (m) { push(); cur = { t: toSec(m[1]), who: m[2].trim(), to: m[3].trim(), text: m[4] }; continue; }
    m = line.match(/^\s*(\d{1,2}:\d{2}:\d{2})\s+From\s+(.+?)\s*:\s*(.*)$/i);
    if (m) { push(); cur = { t: toSec(m[1]), who: m[2].trim(), to: 'Everyone', text: m[3] }; continue; }
    m = line.match(/^\s*(\d{1,2}:\d{2}:\d{2})(?:\.\d+)?\t+\s*([^\t]{1,70}?)\s*:?\s*\t+(.*)$/) || line.match(/^\s*(\d{1,2}:\d{2}:\d{2})\s{1,}([^:\t]{1,60}?)\s*:\s+(.*)$/);
    if (m) { push(); cur = { t: toSec(m[1]), who: m[2].replace(/:$/, '').trim(), to: 'Everyone', text: m[3] }; continue; }
    if (cur && line.trim()) cur.text += '\n' + line.trim();
  }
  push();
  // a reply carries the quoted message in front of it: keep only what the person wrote
  for (const c of out) {
    const q = c.text.match(/^Replying to\s+["“][\s\S]*?["”]\s*\n+([\s\S]+)$/i);
    if (q) c.text = q[1];
    c.text = redact(squash(c.text));
  }
  // the host's own saved chat uses the time of day; make it count from the first message
  if (out.length && out[0].t > 6 * 3600) { const base = out[0].t; out.forEach((c) => { c.t = Math.max(0, c.t - base); c.fromClock = true; }); }
  return out.filter((c) => c.text && !/^(removed a|reacted to)\b/i.test(c.text));
}

const clean = (n) => String(n || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{M} ]/gu, ' ').replace(/\s+/g, ' ').trim();
export const TEAM_NAMES = ['Saurabh Bhatnagar', 'Saurabh Sir', 'SB Sir', 'FlexiFunnels', 'FlexiFunnels Team', 'FlexiFunnels Support'];
export function isTeam(name, team = TEAM_NAMES) {
  const n = clean(name);
  return !!n && team.some((t) => { const c = clean(t); return c && (n === c || n.startsWith(c + ' ')); });
}

const LINK = /https?:\/\/[^\s<>"')\]]+/gi;
export const linksIn = (t) => [...new Set((String(t).match(LINK) || []).map((u) => u.replace(/[.,;:!?]+$/, '')))];

// Answers to "type 1", "type yes", a city, a greeting: part of the energy, not a question for support.
const CHATTER = /^(?:y+e+s+|yeah|yep|no+|haa?n?|ha+n ?ji|ji|nahi|nhi|[0-9]{1,3}|[a-d]|t|f|true|false|ok+|okay|done|hi+|hello+|hey+|namaste|thanks?|thank ?you.*|ty|nice|great|wow|super|good (?:morning|evening|afternoon).*|gm|ge|audible|clear|visible|present|ready|जी|हाँ|हां|नहीं|[\p{Emoji}\p{P}\s\d]+)(?:\s*sir)?[\s!.?,]*$/iu;
const ASKING = /[?？]|\b(kya|kaise|kese|kab|kahan|kaha|kitna|kitne|kitni|kaun|konsa|kyu|kyun|how|what|when|where|which|why|who|can|will|does|is there|do we|price|cost|fees?|refund|recording|replay|link|certificate|emi|access|eligible|milega|milegi|chahiye|nahi ho|not working|issue|problem|error|unable|cant|can't|help)\b|क्या|कैसे|कब|कहाँ|कहां|कितन|कौन|क्यों|मिलेगा|चाहिए/iu;
export const isQuestion = (t) => { const s = String(t || '').trim(); return s.length > 3 && !CHATTER.test(s) && ASKING.test(s); };

// Splits the chat into what the team posted (bonuses, links) and what attendees asked (without names)
export function splitChat(chat, team) {
  const host = []; const asked = [];
  for (const c of chat) {
    if (isTeam(c.who, team)) host.push({ t: c.t, text: c.text, links: linksIn(c.text), private: !/everyone|all|panelists and attendees/i.test(c.to || 'Everyone') });
    else if (isQuestion(c.text)) asked.push({ t: c.t, text: c.text });
  }
  return { host, asked };
}

// Joins short cues into passages of about a minute, breaking at pauses and never mid-sentence if it can be helped
export function passages(cues, seconds = 70) {
  const out = [];
  let cur = null;
  for (const c of cues) {
    const gap = cur ? c.t0 - cur.t1 : 0;
    const long = cur && cur.t1 - cur.t0 >= seconds;
    const ended = cur && /[.!?।]["”']?$/.test(cur.text);
    if (!cur || gap > 8 || (long && (ended || cur.t1 - cur.t0 >= seconds * 1.5)) || cur.text.length > 1500) {
      if (cur) out.push(cur);
      cur = { t0: c.t0, t1: c.t1, text: c.text };
    } else { cur.text += ' ' + c.text; cur.t1 = Math.max(cur.t1, c.t1); }
  }
  if (cur) out.push(cur);
  return out.map((p, i) => ({ id: i, t0: Math.round(p.t0), t1: Math.round(p.t1), text: squash(p.text) }));
}
