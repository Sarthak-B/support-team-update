// Turns a customer's message into a reply, using only what the desk knows.
import { desk, finder, save, local, stamp, sync } from './desk.js';
import { groqJson } from '../../core/groq.mjs';
import { askPrompt, askSystem } from '../../core/prompts.mjs';
import { ASK_SHAPE } from '../../core/prompts.mjs';
import { noteLine, rows, showDate, showTime, sourcesOf } from '../../core/records.mjs';
import { clip, detectLang, squash } from '../../core/text.mjs';
import { redact } from '../../core/captions.mjs';
import { backed, strangeLinks } from '../../core/check.mjs';

const list = (x) => (Array.isArray(x) ? x : []);
const now = () => `${showDate(Date.now(), { year: true })}, ${showTime(Date.now())} IST`;

export function suggestions(message, campaign) {
  if (squash(message).length < 9) return [];
  const { finder: f, lean } = finder();
  return f.ready(message, { campaign, lean });
}

// Cleans up what the AI returned and checks it against the notes it was given
export function settle(r, notes, message) {
  const text = notes.map((n) => `${n.title} ${n.text} ${n.quote || ''} ${n.url || ''}`).join('\n');
  const reply = []; const know = list(r.know).map(squash).filter(Boolean).slice(0, 4); let dropped = false;
  for (const x of list(r.reply)) {
    const t = squash(typeof x === 'string' ? x : x?.t).replace(/\*\*?|__|^[-•]\s*/g, '').replace(/\s*—\s*/g, ', ');
    if (!t) continue;
    const s = [...new Set(list(x?.s).map(Number).filter((n) => notes[n - 1]))];
    if (strangeLinks(t, text).length) { dropped = true; continue; } // a link nobody gave us never goes out
    reply.push({ t, s, ...(backed(t, `${text}\n${message}`) ? {} : { odd: true }) });
  }
  if (dropped) know.unshift('A line was left out because it had a link that isn’t in the notes.');
  if (reply.some((x) => x.odd)) know.unshift('Check the marked number. It isn’t in the notes.');
  const found = ['yes', 'partly', 'no'].includes(r.found) ? r.found : 'partly';
  return { found: found === 'yes' && (dropped || reply.some((x) => x.odd)) ? 'partly' : found, reply, know, ask: squash(r.ask), look: squash(r.look) };
}

// An update may have come in a moment ago. Look first, but don't keep support waiting for it.
const freshen = () => (Date.now() - desk.lastSync < 1500 ? null : Promise.race([sync(), new Promise((r) => setTimeout(r, 1500))]).catch(() => {}));

export async function answer({ message, campaign = '', lang = '', extra = '', only = null, onStep = () => {}, signal }) {
  const started = Date.now(); const safe = redact(clip(message, 2200)); const say = lang || detectLang(message);
  if (!only) await freshen();
  const { finder: f, lean } = finder();
  let notes = only || f.pick(safe, { campaign, lean });
  onStep({ notes: notes.length, all: f.notes.length });
  const ask = (ns, more) => groqJson({
    key: desk.bundle.groq, models: desk.bundle.models || undefined, signal, maxOut: 1000, temperature: 0.35, system: askSystem(say),
    prompt: askPrompt({ message: safe, notes: ns.map((n, i) => noteLine(n, i + 1, desk.db)).join('\n'), now: now(), extra: more }),
  });
  let res = await ask(notes, extra); let out = settle(res.data, notes, safe);
  if (out.found === 'no' && out.look && !only) { // it asked to look again with other words
    const more = f.pick(`${safe} ${out.look}`, { campaign, lean }); const have = new Set(notes.map((n) => n.key));
    if (more.some((n) => !have.has(n.key))) { onStep({ again: true }); notes = more; res = await ask(notes, extra); out = settle(res.data, notes, safe); }
  }
  return { ...out, lang: say, notes: Object.fromEntries(notes.map((n, i) => [i + 1, n])), engine: 'Groq', model: res.model, left: res.left, ms: Date.now() - started, message, campaign };
}
export { ASK_SHAPE };

export const plain = (r) => r.reply.map((x) => x.t).join(' ');
export function asEmail(r, name = '') {
  const hi = { english: `Hi${name ? ` ${name}` : ''},`, hinglish: `Namaste${name ? ` ${name} ji` : ''},`, hindi: `नमस्ते${name ? ` ${name} जी` : ''},` }[r.lang] || 'Hi,';
  const bye = { english: 'If anything is still unclear, just reply to this email.\n\nWarm regards,', hinglish: 'Kuch aur poochna ho to isi email par reply kar dijiye.\n\nDhanyavaad,', hindi: 'कुछ और पूछना हो तो इसी ईमेल पर रिप्लाई कर दीजिए।\n\nधन्यवाद,' }[r.lang];
  return `${hi}\n\n${r.reply.map((x) => x.t).join(' ')}\n\n${bye}\n${desk.db.setting.main?.sign_off || 'FlexiFunnels Support'}`;
}

// What gets asked, saved now and then, so the patterns of today's questions are never lost
let waiting = []; let timer = 0;
// which updates, sessions and pages the sentences of a reply rest on
export const usedIn = (r) => [...new Set(list(r.reply).flatMap((x) => list(x.s)).map((n) => r.notes[n]).filter(Boolean).flatMap(sourcesOf))].slice(0, 14);
// how many replies used each of them
export function uses() {
  const count = new Map();
  for (const row of [...rows(desk.db, 'log').flatMap((l) => list(l.rows)), ...waiting]) for (const k of new Set(list(row.used))) count.set(k, (count.get(k) || 0) + 1);
  return count;
}
const device = () => { let d = local.get('device'); if (!d) { d = Math.random().toString(36).slice(2, 8); local.set('device', d); } return d; };
export function note(row) {
  waiting.push({ at: new Date().toISOString(), by: desk.me?.name || '', ...row, q: redact(clip(row.q, 400)) });
  clearTimeout(timer); timer = setTimeout(flush, 45000);
}
export function flush() {
  if (!waiting.length || !desk.key) return;
  const mine = waiting; waiting = []; const id = `${new Date().toISOString().slice(0, 10)}-${device()}`;
  const was = desk.db.log[id]?.rows || [];
  save('log', id, { id, rows: [...was, ...mine].slice(-400) }).catch(() => { waiting = mine.concat(waiting); });
}
export const makeAnswer = (id, { q, a, campaign, also = [], from_question = '' }) => ({ id, q: squash(q), a: a.trim(), campaign: campaign || '', also, from_question, ...stamp() });
