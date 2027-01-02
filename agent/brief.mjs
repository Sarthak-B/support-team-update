// Turns everything known about a campaign (its pages, what Sir said live, the team's updates and answers)
// into the brief support works from. Every line keeps the codes of the facts behind it.
import * as P from '../core/prompts.mjs';
import { rows, when, resolve, showDate, showTime, sessionState } from '../core/records.mjs';
import { clip, clock, likeness, squash, tokensOf } from '../core/text.mjs';
import { backed, numbersIn } from '../core/check.mjs';

const RANK = { offer: 0, price: 0, bonus: 0, who: 0, condition: 0, refund: 0, date: 1, join: 1, promise: 2, faq: 2, link: 2, contact: 3, agenda: 4, other: 4 };
const list = (x) => (Array.isArray(x) ? x : []);

export function factsFor(db, cid, room = 3000) {
  const all = [];
  const put = (letter, full, rank, line) => all.push({ letter, full, rank, line, at: all.length });
  const c = db.campaign[cid];
  if (c?.note) put('U', `c:${cid}`, -1, squash(c.note));
  for (const u of rows(db, 'update')) if (u.campaign === cid && u.kind !== 'agent') put('U', `u:${u.id}`, -1, squash(u.text));
  for (const a of rows(db, 'answer')) if (a.campaign === cid) put('A', `a:${a.id}`, -1, `Q: ${clip(a.q, 160)} A: ${clip(a.a, 400)}`);
  for (const p of rows(db, 'page')) {
    if (p.campaign !== cid || p.hidden) continue;
    list(db.read[p.id]?.facts).forEach((f, i) => put('P', `p:${p.id}:${i}`, RANK[f.k] ?? 4, `[${f.k}] ${f.t}`));
  }
  for (const s of rows(db, 'session')) {
    if (s.campaign !== cid) continue;
    list(db.heard[s.id]?.points).forEach((h, i) => put('H', `h:${s.id}:${i}`, (RANK[h.k] ?? 4) + (h.sure === false ? 0.5 : 0), `[${clock(h.t)}, ${h.k}] ${h.text}${h.said ? ` (his words: "${clip(h.said, 130)}")` : ''}${h.sure === false ? ' (captions unclear)' : ''}`));
  }
  for (const p of rows(db, 'page')) {
    if (p.campaign || p.hidden || !['policy', 'help'].includes(p.kind || db.read[p.id]?.kind)) continue;
    list(db.read[p.id]?.facts).forEach((f, i) => { if (f.k === 'refund') put('G', `p:${p.id}:${i}`, 3.5, `[refund] ${f.t}`); });
  }
  let used = 0; const keep = [];
  for (const f of [...all].sort((a, b) => a.rank - b.rank || a.at - b.at)) {
    const cost = tokensOf(f.line) + 5;
    if (used + cost > room) continue;
    used += cost; keep.push(f);
  }
  keep.sort((a, b) => a.at - b.at);
  const n = {}; const codes = new Map();
  const lines = keep.map((f) => { const code = `${f.letter}${(n[f.letter] = (n[f.letter] || 0) + 1)}`; codes.set(code, f); return `${code} ${f.line}`; });
  return { text: lines.join('\n'), codes, total: all.length, kept: keep.length, live: keep.some((f) => f.letter === 'H'), page: keep.some((f) => f.letter === 'P') };
}

// ---------------------------------------------------------------- nothing goes in that the facts don't back up
const blank = (v) => !squash(v) || /^(none|n\/?a|not (mentioned|specified|given|stated|covered)|unknown|empty|-)\.?$/i.test(squash(v));
function settle(items, facts, fields, { strict = false } = {}) {
  const everything = [...facts.codes.values()].map((f) => f.line).join('\n');
  return list(items).map((x) => {
    const o = {};
    for (const f of fields) o[f] = blank(x[f]) ? '' : squash(x[f]);
    o.src = [...new Set(list(x.src).map((c) => facts.codes.get(String(c).trim().replace(/[[\]]/g, ''))?.full).filter(Boolean))];
    const cited = list(x.src).map((c) => facts.codes.get(String(c).trim())?.line).filter(Boolean).join('\n');
    const words = fields.filter((f) => f !== 'url' && f !== 'link').map((f) => o[f]).join(' ');
    if (!backed(words, cited || everything)) { if (strict && !backed(words, everything)) return null; if (!backed(words, everything)) o.check = true; }
    return o;
  }).filter((o) => o && o.src.length && fields.some((f) => o[f]));
}

export async function buildBrief({ db, cid, ai, now = Date.now(), log = () => {} }) {
  const c = db.campaign[cid];
  if (!c) return null;
  const room = ai.claude ? 40000 : 3000;
  const facts = factsFor(db, cid, room);
  if (!facts.kept) return null;
  const today = `${showDate(now, { year: true })}, ${showTime(now)} IST`;
  const name = c.auto_name ? '' : c.name;

  const main = await ai.json({ system: P.BRIEF_SYSTEM, prompt: P.briefPrompt({ today, name, facts: facts.text }), shape: P.BRIEF_SHAPE, maxOut: 2900 });
  const live = facts.live
    ? await ai.json({ system: P.LIVE_SYSTEM, prompt: P.livePrompt({ name: main.name || c.name, facts: facts.text }), shape: P.LIVE_SHAPE, maxOut: 2000 }) : { live_only: [] };
  const themes = list(db.pattern.all?.themes).slice(0, 10).map((t) => `${t.theme} (${t.count} times), e.g. "${clip(t.examples?.[0] || '', 80)}"`).join('\n');
  const waiting = rows(db, 'question').filter((q) => q.campaign === cid && q.status === 'open').map((q) => `- ${clip(q.q, 120)}`).slice(0, 12).join('\n');
  const qaFacts = ai.claude ? facts : factsFor(db, cid, Math.max(1400, room - 350 - tokensOf(themes) - tokensOf(waiting)));
  const qa = await ai.json({ system: P.QA_SYSTEM, prompt: P.qaPrompt({ name: main.name || c.name, facts: qaFacts.text, past: themes, open: waiting }), shape: P.QA_SHAPE, maxOut: 2900 });
  log('The brief is written');

  const one = (x) => (blank(x?.text) ? { text: '', src: [] } : settle([x], facts, ['text'])[0] || { text: '', src: [] });
  return {
    id: cid, made_at: new Date(now).toISOString(), ai: ai.name, name: squash(main.name), one_line: squash(main.one_line), type: main.type, for_whom: blank(main.for_whom) ? '' : squash(main.for_whom),
    when: list(main.when).map((w) => ({ label: squash(w.label), start: iso(w.start), end: iso(w.end), src: list(w.src).map((x) => facts.codes.get(String(x).trim())?.full).filter(Boolean) })).filter((w) => w.start && w.src.length),
    join: one(main.join), refund: one(main.refund),
    offers: settle(main.offers, facts, ['name', 'price', 'was', 'what', 'condition', 'until', 'link']),
    bonuses: settle(main.bonuses, facts, ['name', 'value', 'who', 'how', 'until']),
    who_gets_what: settle(main.who_gets_what, facts, ['who', 'gets', 'condition']),
    fine_print: settle(main.fine_print, facts, ['point', 'why']),
    links: settle(main.links, facts, ['label', 'url']).filter((l) => /^https?:\/\//.test(l.url)),
    live_only: settle(live.live_only, facts, ['claim', 'page_says', 'tell']).filter((x) => x.src.some((s) => s.startsWith('h:'))),
    questions: settle(qa.questions, qaFacts, ['q', 'a'], { strict: true }).filter((x) => x.q && x.a),
    mixups: settle(qa.mixups, qaFacts, ['thinks', 'actually', 'say'], { strict: true }).filter((x) => x.thinks && x.actually),
    gaps: list(qa.gaps).map((g) => ({ q: squash(g.q), why: squash(g.why), to: g.to === 'Sir' ? 'Sir' : 'Marketing' })).filter((g) => g.q).slice(0, 6),
    facts: facts.total, used: facts.kept,
  };
}

// Only full dates count. A time without a zone is Indian time.
export function iso(v) {
  const t = squash(v);
  const m = t.match(/^(20\d\d-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::\d\d)?(?:\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?)?$/);
  if (!m) return '';
  const full = `${m[1]}T${m[2] || '00:00'}:00${m[3] || '+05:30'}`;
  return Number.isFinite(Date.parse(full)) ? full : '';
}

// What the brief changes on the desk: the campaign's name, sessions on the calendar, questions for the seniors.
export async function applyBrief({ store, cid, brief, newId, now = Date.now() }) {
  const { db } = store;
  const c = db.campaign[cid];
  const notes = [];
  await store.put('brief', cid, brief);
  if (c.auto_name && brief.name) await store.put('campaign', cid, { ...c, name: clip(brief.name, 70), auto_name: false });

  const own = rows(db, 'session').filter((s) => s.campaign === cid);
  const fresh = [];
  for (const w of brief.when.slice(0, 20)) {
    const t = when(w.start);
    const timed = !/T00:00/.test(w.start);
    const same = own.find((s) => when(s.start) && (Math.abs(when(s.start) - t) < 3 * 3600000 || (!timed && Math.abs(when(s.start) - t) < 86400000)));
    if (same) { fresh.push(same.id); continue; }
    const id = `p-${cid}-${w.start.slice(0, 16).replace(/\D/g, '')}`.slice(0, 60);
    if (db.session[id]?.touched) { fresh.push(id); continue; } // someone moved this session by hand; their date stays
    const src = brief.links.find((l) => /join|zoom/i.test(l.label));
    const page = rows(db, 'page').find((p) => p.campaign === cid && p.url && ['register', 'other', undefined, ''].includes(p.kind || db.read[p.id]?.kind));
    await store.put('session', id, {
      id, campaign: cid, title: clip(w.label && w.label.length > 3 && !/^day \d+$/i.test(w.label) ? w.label : [brief.name || c.name, w.label].filter(Boolean).join(', '), 90),
      start: w.start, end: w.end || '', minutes: w.end ? Math.round((when(w.end) - t) / 60000) : timed ? 150 : 600, status: 'planned', from: 'page',
      page_url: page?.url || '', join_url: src?.url || '', created_at: new Date(now).toISOString(), by: 'Agent',
    });
    fresh.push(id); notes.push(`calendar:${id}`);
  }
  // a date that disappeared from the page disappears from the calendar, unless someone edited it
  if (brief.when.length) {
    for (const s of own) if (s.from === 'page' && !s.touched && !fresh.includes(s.id) && sessionState(s, now) === 'upcoming') store.remove('session', s.id);
  }

  const asked = rows(db, 'question').filter((q) => q.campaign === cid);
  const next = Math.min(...rows(db, 'session').filter((s) => s.campaign === cid && when(s.start) > now).map((s) => when(s.start)), now + 86400000);
  let added = 0;
  for (const g of brief.gaps) {
    if (asked.filter((q) => q.from === 'agent' && q.status === 'open').length + added >= 8) break;
    if (asked.some((q) => likeness(q.q, g.q) > 0.55) || brief.questions.some((q) => likeness(q.q, g.q) > 0.75)) continue;
    const id = newId();
    await store.put('question', id, { id, campaign: cid, q: g.q, why: g.why, to: g.to === 'Sir' ? 'Saurabh sir' : 'Marketing', from: 'agent', by: 'Agent', at: new Date(now).toISOString(), due: new Date(next).toISOString(), status: 'open' });
    asked.push(db.question[id]); added++;
  }
  if (added) notes.push(`questions:${added}`);
  return notes;
}
export { resolve, backed, numbersIn };
