// Reads the two files Zoom gives with every recording: the closed captions (.vtt) and the chat (.txt).
// Phone numbers and emails are removed before anything is stored or sent to an AI.
import { squash, toLatin } from './text.mjs';
import { aroundLinks, bareLink, hostOf, linksIn, linksWithWords, ownSite, withoutLinks, wordsFrom } from './links.mjs';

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
    const to = c.who.match(/^(.+?) to (everyone|all panelists.*|hosts?\b.*|.+\(direct message\))$/i); if (to) { c.who = to[1]; c.to = to[2]; }
    c.raw = squash(c.text); c.text = redact(c.raw); // raw is only looked at here and never kept
  }
  // the host's own saved chat uses the time of day; make it count from the first message
  if (out.length && out[0].t > 6 * 3600) { const base = out[0].t; out.forEach((c) => { c.t = Math.max(0, c.t - base); c.fromClock = true; }); }
  return out.filter((c) => c.text && !/^(removed a|reacted to)\b/i.test(c.text));
}

const clean = (n) => String(n || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{M} ]/gu, ' ').replace(/\s+/g, ' ').trim();
export const TEAM_NAMES = ['Saurabh Bhatnagar', 'Saurabh Sir', 'SB Sir', 'FlexiFunnels', 'FlexiFunnels Team', 'FlexiFunnels Support'];
export function isTeam(name, team = TEAM_NAMES) {
  const n = clean(name); if (/flexi\s?funnels?\b/i.test(name || '')) return true; // "Isha (FlexiFunnels)"
  return !!n && team.some((t) => { const c = clean(t); return c && (n === c || n.startsWith(c + ' ')); });
}

// Answers to "type 1", "type yes", a city, a greeting: part of the energy, not a question for support.
const CHATTER = /^(?:y+e+s+|yeah|yep|no+|haa?n?|ha+n ?ji|ji|nahi|nhi|[0-9]{1,3}|[a-d]|t|f|true|false|ok+|okay|done|hi+|hello+|hey+|namaste|thanks?|thank ?you.*|ty|nice|great|wow|super|good (?:morning|evening|afternoon).*|gm|ge|audible|clear|visible|present|ready|जी|हाँ|हां|नहीं|[\p{Emoji}\p{P}\s\d]+)(?:\s*sir)?[\s!.?,]*$/iu;
const ASKING = /[?？]|\b(kya|kaise|kese|kab|kahan|kaha|kitna|kitne|kitni|kaun|konsa|kyu|kyun|how|what|when|where|which|why|who|can|will|does|is there|do we|price|cost|fees?|refund|recording|replay|link|certificate|emi|access|eligible|milega|milegi|chahiye|nahi ho|not working|issue|problem|error|unable|cant|can't|help)\b|क्या|कैसे|कब|कहाँ|कहां|कितन|कौन|क्यों|मिलेगा|चाहिए/iu;
export const isQuestion = (t) => { const s = String(t || '').trim(); return s.length > 3 && !CHATTER.test(s) && ASKING.test(s); };

// Who talks in a webinar is on the panel: names with a real share of the captions
export function speakersIn(cues) {
  const n = new Map(); let all = 0;
  for (const c of cues) if (c.who) { const w = clean(c.who); n.set(w, (n.get(w) || 0) + 1); all++; }
  return [...n].filter(([w, k]) => w && k >= 8 && k / all >= 0.1).map(([w]) => w);
}
// The team, as seen in one chat: the names in Admin, whoever speaks in the webinar, and whoever keeps posting our own links.
// So a teammate who posts the bonus link under their own name counts too. known: speakers, and teammates seen in other chats.
export function teamIn(chat, team = TEAM_NAMES, known = []) {
  const sure = new Set(known); const out = new Set(); const posts = new Map();
  for (const c of chat) {
    const n = clean(c.who); if (!n || out.has(n)) continue;
    if (sure.has(n) || isTeam(c.who, team)) { out.add(n); continue; }
    const k = (posts.get(n) || 0) + linksIn(c.raw || c.text).filter(ownSite).length; posts.set(n, k); if (k >= 3) out.add(n);
  }
  return out;
}
const DEVICE = /^(i ?phone|i ?pad|galaxy|samsung|redmi|oppo|vivo|realme|one ?plus|android|user|guest|admin|host|zoom)\b/; // a name many people have
export const CHAT = 2; // how chats are read. A chat that was read in an older way is read again.

// An attendee's own profile or phone number isn't kept. A group's invitation is: a teammate may have posted it.
const PERSONAL = /^(?:[\w-]+\.)*(instagram|facebook|linkedin|twitter|x|threads|snapchat)\.(com|net)(\/|$)|^(wa\.me|api\.whatsapp\.com)(\/|$)|^t\.me\/(?!\+|joinchat)|\d{10}/;
// "Click here 👇" and "type YES in the chat" don't say what a link is for
const EMPTY = new Set('click clik here link links url the this that is below open tap press check get it now yahan yaha yahaan par pe se kare karo karein karen kar kijiye kijie kijiyega karke is isko iss ye yeh yah wala wali to for you your all everyone guys please pls plz sir ji hai hain de di diya gaya gayi aap apna apni sab sabhi log chat box mein me main mai and or on in at a an niche neeche upar fast jaldi quick hurry again fir phir lijiye lo le lein the same one'.split(' '));
const says = (t) => (toLatin(t).toLowerCase().match(/\p{L}{2,}/gu) || []).some((w) => !EMPTY.has(w));
const PROMPTING = /^(please\s+|pls\s+)?(type|comment|write|likhiye|likho|likhe\w*|batao|bataiye)\b|\btype (yes|1|ok|done)\b/i;
const everyone = (c) => /everyone|all|panelists and attendees/i.test(c.to || 'Everyone');
const ABOUT_LINK = /\b(link|url|tool|form|sheet|template|prompt|file|pdf|page|group|download|code)s?\b|लिंक|टूल/i;

// Splits a chat into what the team posted, every link in it with the words around it, and what attendees asked.
// No attendee's name is kept. A link keeps "by": team, or chat when someone posted it whom the desk doesn't know.
export function splitChat(chat, team, ours = teamIn(chat, team)) {
  const host = []; const asked = []; const links = new Map(); const mine = (c) => ours.has(clean(c.who));
  const say = (c) => !linksIn(c.raw || c.text).length && says(c.text) && !CHATTER.test(c.text) && !PROMPTING.test(c.text);
  const next = (i) => { for (let j = i + 1; chat[j] && chat[j].t - chat[i].t <= 150; j++) if (chat[j].who === chat[i].who) return chat[j]; return null; };
  const near = (i, step, secs, ok) => { for (let j = i + step; chat[j] && Math.abs(chat[j].t - chat[i].t) <= secs; j += step) if (ok(chat[j]) && say(chat[j])) return step > 0 && linksIn(next(j)?.raw || '').length ? '' : wordsFrom(chat[j].text, step < 0); return ''; }; // words that come before another link belong to that one
  chat.forEach((c, i) => {
    const raw = c.raw || c.text; const us = mine(c); const open = everyone(c); const found = linksWithWords(raw);
    if (us) host.push({ t: c.t, text: found.length ? aroundLinks(raw, redact) : c.text, links: [...new Set(found.map((x) => x.url))], private: !open });
    else if (isQuestion(found.length ? withoutLinks(c.text) : c.text)) asked.push({ t: c.t, text: c.text });
    if (!open) return;
    for (const { url, label } of found) {
      const key = bareLink(url);
      if (!key || !hostOf(url).includes('.') || /[[\]]/.test(url) || (!us && PERSONAL.test(key))) continue;
      // "Here is the AI tool 👇" and the link are often two messages, sometimes from two people
      const e = links.get(key) || { url, t: c.t, n: 0, by: 'chat', labels: [] }; links.set(key, e); e.n++;
      if (us && e.by !== 'team') { e.by = 'team'; e.t = c.t; e.labels = []; }
      if (!us && e.by === 'team') continue; // what attendees write next to our link ("not opening") isn't its name
      const own = (x) => x.who === c.who; const words = redact((says(label) && label) || (e.labels.length ? '' : near(i, -1, 75, own) || near(i, 1, 30, own) || (us ? near(i, -1, 45, mine) : '')));
      if (words && (us || !isQuestion(words)) && !e.labels.some((l) => l.toLowerCase() === words.toLowerCase())) e.labels.push(words);
      // what people were asking for just then says what the link is, when nobody wrote it next to it
      if (us && !e.labels.length && !e.asked) e.asked = [...new Set(chat.filter((x) => x.t >= c.t - 240 && x.t <= c.t + 30 && !mine(x) && ABOUT_LINK.test(x.text) && !linksIn(x.text).length && x.text.length < 120).map((x) => squash(x.text).toLowerCase()))].slice(-2).join(' / ');
    }
  });
  const all = [...links.values()].map(({ labels, asked: q, ...e }) => ({ ...e, label: labels.sort((a, b) => Math.min(b.length, 120) - Math.min(a.length, 120)).slice(0, 2).join(' / ').slice(0, 300), ...(q && !labels.length ? { asked: q } : {}) }));
  return {
    host, asked, links: [...all.filter((l) => l.by === 'team').slice(0, 150), ...all.filter((l) => l.by !== 'team').sort((a, b) => b.n - a.n).slice(0, 60)],
    // names: teammates recognised here, so that they are recognised in the next chat too
    chat: { v: CHAT, messages: chat.length, ...(chat.some((c) => c.fromClock) ? { clock: true } : {}), names: [...teamIn(chat, team)].filter((n) => n.includes(' ') && !DEVICE.test(n)).slice(0, 12) },
  };
}
// The links of a session's chat. Chats that were read before the desk kept them only have the team's messages.
export const linksOf = (script) => script?.links || splitChat((script?.host || []).map((m) => ({ t: m.t, who: 'team', text: m.text, to: m.private ? 'Hosts' : '' })), [], new Set(['team'])).links;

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
