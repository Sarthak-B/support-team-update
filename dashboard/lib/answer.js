// Turns a customer's message into a reply, using only what the desk knows.
import { desk, finder, save, local, stamp, sync } from './desk.js';
import { groqJson } from '../../core/groq.mjs';
import { askPrompt, askSystem } from '../../core/prompts.mjs';
import { ASK_SHAPE } from '../../core/prompts.mjs';
import { noteLine, rows, showDate, showTime, sourcesOf } from '../../core/records.mjs';
import { clip, detectLang, squash } from '../../core/text.mjs';
import { redact } from '../../core/captions.mjs';
import { linkOf, replyLinks, settle } from '../../core/reply.mjs';
import { bareLink } from '../../core/links.mjs';
import { wantsLink } from '../../core/search.mjs';

const list = (x) => (Array.isArray(x) ? x : []);
const now = () => `${showDate(Date.now(), { year: true })}, ${showTime(Date.now())} IST`;

export function suggestions(message, campaign) {
  if (squash(message).length < 9) return [];
  const { finder: f, lean } = finder();
  return f.ready(message, { campaign, lean });
}

// An update may have come in a moment ago. Look first, but don't keep support waiting for it.
const freshen = () => (Date.now() - desk.lastSync < 1500 ? null : Promise.race([sync(), new Promise((r) => setTimeout(r, 1500))]).catch(() => {}));

// only: the notes of the reply that is on screen, when it is wanted in another language. was: that reply.
export async function answer({ message, campaign = '', lang = '', extra = '', only = null, was = null, onStep = () => {}, signal }) {
  const started = Date.now(); const safe = redact(clip(message, 2200)); const say = lang || detectLang(message);
  if (!only) await freshen();
  const { finder: f, lean } = finder(); const opts = { campaign, lean };
  let notes = only || f.pick(safe, opts);
  onStep({ notes: notes.length, all: f.notes.length });
  const ask = (ns, more) => groqJson({
    key: desk.bundle.groq, models: desk.bundle.models || undefined, signal, maxOut: 1000, temperature: 0.35, system: askSystem(say, { links: ns.some((n) => n.type === 'link') }),
    prompt: askPrompt({ message: safe, notes: ns.map((n, i) => noteLine(n, i + 1, desk.db)).join('\n'), now: now(), extra: more }),
  });
  const check = (r, ns) => settle(r.data, ns, safe, { lang: say, db: desk.db });
  let res = await ask(notes, extra); let out = check(res, notes);
  if (!only && out.found !== 'yes' && (out.look || out.found === 'no')) { // not all of it was there: look again with other words, and leave out what was no use
    const good = new Set([...out.reply.flatMap((x) => x.s), ...out.links].map((n) => notes[n - 1]).filter(Boolean)); const had = new Set(notes.map((n) => n.key));
    const more = f.pick(`${out.look} ${safe}`, { ...opts, keep: [...good].slice(0, 7), skip: new Set(notes.filter((n) => !good.has(n) && !n.news).map((n) => n.key)), everywhere: true });
    if (more.filter((n) => !had.has(n.key)).length >= (out.found === 'no' ? 1 : 2)) {
      onStep({ again: true });
      try { const second = await ask(more, extra); const next = check(second, more); const worth = { no: 0, partly: 1, yes: 2 }; if (worth[next.found] >= worth[out.found]) { res = second; out = next; notes = more; } } catch (e) { if (e.kind === 'stopped') throw e; } // the first reply still stands
    }
  }
  // the other links they may mean, so that one tap is enough when it is another one
  const seen = new Set(replyLinks(out.reply)); const links = []; const linky = wantsLink(safe); const most = out.found === 'yes' ? 2 : linky && !seen.size ? 6 : 3; const q = `${safe} ${out.look}`;
  const offer = (n) => { const k = bareLink(linkOf(n)); if (!k || seen.has(k) || links.length >= most) return; seen.add(k); let i = notes.findIndex((x) => x.key === n.key); if (i < 0) { notes = [...notes, n]; i = notes.length - 1; } links.push(i + 1); };
  out.links.forEach((i) => offer(notes[i - 1]));
  if (was) list(was.links).forEach((i) => was.notes[i] && offer(was.notes[i]));
  else if (linky && out.found !== 'yes') {
    for (const everywhere of [false, true]) f.links(q, { ...opts, max: 12, everywhere, least: 0.45 }).forEach(offer);
    if (!replyLinks(out.reply).size) f.links(q, { ...opts, max: 12 }).forEach((n) => links.length < 4 && offer(n)); // nothing came close: the newest ones
  }
  links.sort((a, b) => !!notes[a - 1].loose - !!notes[b - 1].loose); // what someone we don't know posted comes last
  return { ...out, links, lang: say, notes: Object.fromEntries(notes.map((n, i) => [i + 1, { ...n, hint: undefined }])), engine: 'Groq', model: res.model, left: res.left, ms: Date.now() - started, message, campaign };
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
