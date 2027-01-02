// What the AI returned, checked before anyone sees it. The same for a quick reply and for Claude's deeper one.
import { backed, strangeLinks } from './check.mjs';
import { bareLink, linksIn } from './links.mjs';
import { shortDay } from './records.mjs';
import { clip, squash } from './text.mjs';

const list = (x) => (Array.isArray(x) ? x : []);
// When nothing is certain, there is still something polite to send
const HOLD = { english: 'We’re checking this with our team and will reply to you here.', hinglish: 'Hum yeh apni team se check karke aapko yahin reply karte hain.', hindi: 'हम यह अपनी टीम से पूछकर आपको यहीं जवाब देते हैं।' };
const HERE = { english: 'Here’s the link: ', hinglish: 'Yeh raha link: ', hindi: 'यह रहा लिंक: ' };

// The teammate doesn't see the numbers of the notes, so "note 2" becomes what it is
function nameOf(n, db) {
  const s = db?.session?.[n.session]; const day = shortDay(n.when);
  if (s) return `“${clip(s.title, 44)}”${day ? ` of ${day}` : ''}`;
  if (n.page) return `the page “${clip(db?.read?.[n.page]?.title || 'a page', 44)}”`;
  return n.by ? `${n.by}’s ${n.type === 'answer' ? 'answer' : 'update'}` : n.origin === 'plan' ? 'the calendar' : 'our notes';
}
const NUMBERED = /(\b(?:please|kindly|also|do|to|must|should)\s+)?(\()?\b(?:the )?notes?\s*(?:no\.?|number|#)?\s*(\d+(?:\s*(?:,|and|&|or)\s*(?:note\s*)?\d+)*)(\))?/gi;
export function unnumber(text, notes, db) {
  const names = (ds) => [...new Set(ds.match(/\d+/g).map((d) => (notes[d - 1] ? nameOf(notes[d - 1], db) : 'our notes')))].join(' and ');
  return squash(String(text || '').replace(NUMBERED, (m, verb, open, ds, close) => (verb ? m : `${open || ''}${names(ds)}${close || ''}`)) // "please note 2 things" is about two things
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (m, ds) => `(${names(ds)})`)).replace(/^./, (c) => c.toUpperCase());
}
const factsOf = (notes) => notes.map((n) => `${n.title} ${n.text} ${n.quote || ''} ${n.url || ''} ${n.link || ''}`).join('\n');

// { found, reply, know, ask, look, links }: links are the numbers of the notes with a link they may mean, best first
export function settle(r, notes, message, { lang = 'english', db = null } = {}) {
  const all = factsOf(notes); const safe = factsOf(notes.filter((n) => !n.loose)); const reply = []; let strange = false; let unsure = false;
  const know = list(r.know).map((t) => unnumber(t, notes, db)).filter(Boolean).slice(0, 4);
  for (const x of list(r.reply)) {
    const t = squash(typeof x === 'string' ? x : x?.t).replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1: $2').replace(/\*\*?|__|^[-•]\s*/g, '').replace(/\s*—\s*/g, ', ').replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '');
    if (!t) continue;
    if (strangeLinks(t, all).length) { strange = true; continue; } // a link nobody gave us never goes out
    if (strangeLinks(t, safe).length) { unsure = true; continue; } // nor one that only someone we don't know has posted
    const s = [...new Set(list(x?.s).map(Number).filter((n) => notes[n - 1]))];
    for (const u of linksIn(t)) if (!s.some((n) => factsOf([notes[n - 1]]).includes(u))) { const i = notes.findIndex((n) => n.link && bareLink(n.link) === bareLink(u)); if (i >= 0) s.unshift(i + 1); } // the link's own note comes first
    reply.push({ t, s: [...new Set(s)], ...(backed(t, `${all}\n${message}`) ? {} : { odd: true }) });
  }
  if (unsure) know.unshift('A link was left out of the reply, because someone who may be an attendee posted it. It’s in the list below. Open it before you send it.');
  if (strange) know.unshift('A line was left out because it had a link that isn’t in the notes.');
  if (reply.some((x) => x.odd)) know.unshift('Check the marked number. It isn’t in the notes.');
  let found = ['yes', 'partly', 'no'].includes(r.found) ? r.found : 'partly';
  if (found === 'yes' && (strange || unsure || reply.some((x) => x.odd))) found = 'partly';
  const held = !reply.length; if (held) { found = 'no'; reply.push({ t: HOLD[lang] || HOLD.english, s: [] }); }
  return { found, reply, know, ask: unnumber(r.ask, notes, db), look: squash(r.look), links: [...new Set(list(r.links).map(Number))].filter((n) => notes[n - 1] && linkOf(notes[n - 1])), ...(held ? { held } : {}) };
}

// The link a note is about
export const linkOf = (n) => n?.link || linksIn(n?.text || '')[0] || '';
export const replyLinks = (reply) => new Set(list(reply).flatMap((x) => linksIn(x.t)).map(bareLink));
// The teammate picked the right link from the list: it takes the place of the one in the reply, or of the "we're checking" line
export function withLink(r, number) {
  const url = linkOf(r.notes[number]); const at = r.reply.findIndex((x) => linksIn(x.t).length); const reply = structuredClone(r.reply);
  if (at >= 0) { const old = linksIn(reply[at].t)[0]; const typed = reply[at].t.includes(old) ? old : old.replace(/^https?:\/\//, ''); reply[at] = { t: reply[at].t.replace(typed, () => url), s: [number] }; } else {
    const line = { t: `${HERE[r.lang] || HERE.english}${url}`, s: [number] };
    if (r.held || r.found === 'no') reply.splice(0, reply.length, line); else reply.push(line);
  }
  return { ...r, reply, found: 'yes', picked: number, held: false, ask: '', know: [] };
}
