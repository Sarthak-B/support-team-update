// What the desk knows, and how it is laid out.
//
// Every record is one locked file on the repo's "data" branch: r/<collection>/<id>.json
// Two owners, never the same file, so the team and the agent can't overwrite each other:
//   team    setting campaign page session question answer update bank log
//   agent   read thumb script heard brief pattern job
import { clip, clock, squash } from './text.mjs';

export const COLLECTIONS = ['setting', 'campaign', 'page', 'session', 'question', 'answer', 'update', 'bank', 'log',
  'read', 'thumb', 'script', 'heard', 'brief', 'pattern', 'job'];
export const label = (col, id) => `${col}/${id}`;
export const filePath = (col, id) => `r/${col}/${id}.json`;
export function fromPath(path) {
  const m = String(path).match(/^r\/([a-z]+)\/([\w.-]+)\.json$/);
  return m && COLLECTIONS.includes(m[1]) ? { col: m[1], id: m[2] } : null;
}
export const emptyDb = () => Object.fromEntries(COLLECTIONS.map((c) => [c, {}]));
export const rows = (db, col) => Object.values(db[col] || {});

// Where a fact comes from. The dashboard gives each its own colour and underline.
export const ORIGIN = {
  page: 'On the page', live: 'Said live', senior: 'Confirmed by the team', policy: 'Policy', plan: 'Calendar and notes',
};

export const KINDS = {
  offer: 'Offer', price: 'Price', bonus: 'Bonus', who: 'Who gets it', condition: 'Condition', date: 'Date', join: 'How to join',
  refund: 'Refund', contact: 'Contact', link: 'Link', promise: 'Promise', agenda: 'What’s covered', faq: 'FAQ', other: 'Other',
};
export const PAGE_KINDS = {
  register: 'Registration page', closing: 'Closing / offer page', replay: 'Replay page', thankyou: 'Thank-you page',
  checkout: 'Checkout', plan: 'Plan or sheet', policy: 'Policy', help: 'Help article', other: 'Other page',
};

// ---------------------------------------------------------------- calendar
const IST = 'Asia/Kolkata';
export const DAY = 86400000;
export const when = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : 0; };
export function dayKey(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}
export function showDate(v, opts = {}) {
  const t = typeof v === 'number' ? v : when(v);
  if (!t) return '';
  const o = { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short', ...(opts.year ? { year: 'numeric' } : {}) };
  return new Intl.DateTimeFormat('en-IN', o).format(t);
}
export function showTime(v) {
  const t = typeof v === 'number' ? v : when(v);
  if (!t) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true }).format(t)
    .replace(/\u202f|\u00a0/g, ' ').replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}
export const sessionEnd = (s) => when(s.end) || (when(s.start) ? when(s.start) + (s.minutes || 150) * 60000 : 0);
export function sessionState(s, now = Date.now()) {
  if (s.status === 'cancelled') return 'cancelled';
  const a = when(s.start); const b = sessionEnd(s);
  if (!a) return 'undated';
  if (s.status === 'done' || now > b) return 'done';
  return now >= a - 10 * 60000 ? 'live' : 'upcoming';
}
export const byStart = (a, b) => when(a.start) - when(b.start);

export function campaignState(c, db, now = Date.now()) {
  if (c.status === 'ended' || c.status === 'on') return c.status;
  const own = rows(db, 'session').filter((s) => s.campaign === c.id && s.status !== 'cancelled');
  if (own.some((s) => ['live', 'upcoming'].includes(sessionState(s, now)))) return own.some((s) => sessionState(s, now) === 'done') ? 'on' : 'upcoming';
  const last = Math.max(0, ...own.map(sessionEnd));
  if (last) return now - last < 21 * DAY ? 'on' : 'ended';
  return now - when(c.created_at) < 45 * DAY ? 'on' : 'ended';
}

// Is this Zoom recording the session already on the calendar?
export function matchSession(list, { start, topic, uuid }) {
  const same = list.find((s) => uuid && s.zoom?.uuid === uuid);
  if (same) return same;
  const t = when(start);
  const words = (x) => new Set(String(x || '').toLowerCase().match(/[a-z0-9\u0900-\u097F]{2,}/g) || []);
  const A = words(topic);
  let best = null; let bestScore = 0;
  for (const s of list) {
    if (s.zoom?.uuid || s.status === 'cancelled' || !when(s.start)) continue;
    const gap = Math.abs(when(s.start) - t) / 3600000;
    if (gap > 3.5) continue;
    const B = words(s.title); let shared = 0;
    A.forEach((w) => { if (B.has(w)) shared++; });
    const score = (3.5 - gap) / 3.5 + (A.size ? shared / A.size : 0);
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return best;
}

// ---------------------------------------------------------------- brief items point at facts by short codes
//   p:<page>:<n> page fact   h:<session>:<n> something Sir said   u:<id> update   a:<id> team answer   n:<session> calendar
export function resolve(db, code) {
  const [k, a, n] = String(code || '').split(':');
  if (k === 'p') {
    const r = db.read[a]; const f = r?.facts?.[+n];
    if (!r) return null;
    const pol = ['policy', 'help'].includes(db.page[a]?.kind || r.kind);
    return { origin: pol ? 'policy' : 'page', text: f?.q || f?.t || '', url: r.final_url || r.url, name: r.title || db.page[a]?.url, page: a };
  }
  if (k === 'h') {
    const h = db.heard[a]; const p = h?.points?.[+n]; const s = db.session[a];
    if (!h) return null;
    return { origin: 'live', text: p?.said || p?.text || '', at: p?.t, name: s?.title || 'Session', session: a, url: s?.replay_url };
  }
  if (k === 'u') { const u = db.update[a]; return u ? { origin: 'senior', text: u.text, name: u.by, when: u.at } : null; }
  if (k === 'a') { const x = db.answer[a]; return x ? { origin: 'senior', text: x.a, name: x.by, when: x.at } : null; }
  if (k === 'c') { const c = db.campaign[a]; return c?.note ? { origin: 'senior', text: c.note, name: c.by } : null; }
  if (k === 'n') { const s = db.session[a]; return s ? { origin: 'plan', text: sessionLine(s), name: s.title, session: a } : null; }
  return null;
}
export const originsOf = (db, codes) => [...new Set((codes || []).map((c) => resolve(db, c)?.origin).filter(Boolean))];

export function sessionLine(s, now = Date.now()) {
  const st = sessionState(s, now);
  const day = when(s.start) ? `${showDate(s.start, { year: true })}, ${showTime(s.start)} IST` : 'date not set';
  const bits = [`${s.title || 'Session'}: ${day}.`];
  bits.push({ upcoming: 'It hasn’t happened yet.', live: 'It is running now.', done: 'It is over.', cancelled: 'It was cancelled.', undated: '' }[st]);
  if (s.replay_url) bits.push(`Replay link: ${s.replay_url}`);
  else if (st === 'done') bits.push('The replay link hasn’t been added yet.');
  if (s.join_url && st !== 'done') bits.push(`Join link: ${s.join_url}`);
  if (s.page_url && st !== 'done') bits.push(`Registration page: ${s.page_url}`);
  if (s.note) bits.push(s.note);
  return bits.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- everything the desk knows, as searchable notes
const list = (x) => (Array.isArray(x) ? x : []);
export function notesOf(db, { now = Date.now() } = {}) {
  const out = [];
  const add = (n) => { const text = squash(n.text); if (text && !(n.campaign && db.campaign[n.campaign]?.hidden) && !(n.session && db.session[n.session]?.hidden)) out.push({ ...n, text, n: out.length }); };
  const campName = (id) => db.campaign[id]?.name || '';

  for (const a of rows(db, 'answer')) {
    if (a.until && when(a.until) < now) continue;
    add({ key: `a:${a.id}`, type: 'answer', origin: 'senior', campaign: a.campaign || '', title: [a.q, ...list(a.also)].join(' / '), text: a.a, by: a.by, when: a.at, src: [`a:${a.id}`] });
  }
  for (const u of rows(db, 'update')) {
    if (u.kind === 'agent') continue;
    add({ key: `u:${u.id}`, type: 'update', origin: 'senior', campaign: u.campaign || '', title: `Update ${campName(u.campaign)}`, text: u.text, by: u.by, when: u.at, src: [`u:${u.id}`] });
  }
  for (const s of rows(db, 'session')) {
    if (s.status === 'cancelled') continue;
    add({ key: `n:${s.id}`, type: 'calendar', origin: 'plan', campaign: s.campaign || '', title: `${s.title} ${campName(s.campaign)} ${sessionState(s, now) === 'done' ? 'date replay recording link' : 'date time schedule join link'}`, text: sessionLine(s, now), session: s.id, src: [`n:${s.id}`],
      near: when(s.start) ? 1 / (1 + Math.abs(when(s.start) - now) / (4 * DAY)) : 0, days: when(s.start) ? Math.round((Date.parse(dayKey(when(s.start))) - Date.parse(dayKey(now))) / DAY) : null });
  }
  for (const c of rows(db, 'campaign')) {
    if (c.note) add({ key: `c:${c.id}`, type: 'note', origin: 'senior', campaign: c.id, title: `${c.name} notes`, text: c.note, by: c.by, src: [] });
  }
  for (const b of rows(db, 'brief')) {
    const c = b.id; const name = campName(c);
    const item = (type, title, text, src) => {
      const codes = list(src); const os = originsOf(db, codes);
      add({ key: `b:${c}:${type}:${out.length}`, type, origin: os[0] || 'page', origins: os, campaign: c, title: `${title}`, text, src: codes, at: codes.map((x) => resolve(db, x)).find((r) => r?.at)?.at });
    };
    for (const o of list(b.offers)) item('fact', `${name} offer price ${o.name || ''}`, [o.name, o.price && `Price: ${o.price}`, o.was && `(was ${o.was})`, o.what, o.condition && `Condition: ${o.condition}`, o.until && `Until: ${o.until}`, o.link && `Link: ${o.link}`].filter(Boolean).join('. '), o.src);
    for (const x of list(b.bonuses)) item('fact', `${name} bonus ${x.name || ''}`, [`Bonus: ${x.name}`, x.value && `worth ${x.value}`, x.who && `Who gets it: ${x.who}`, x.how && `How to claim: ${x.how}`, x.until && `Until: ${x.until}`].filter(Boolean).join('. '), x.src);
    for (const x of list(b.who_gets_what)) item('fact', `${name} who gets eligible`, `${x.who} ${/gets?$/i.test(x.who || '') ? '' : 'get'} ${x.gets}${x.condition ? `. Condition: ${x.condition}` : ''}`, x.src);
    for (const x of list(b.fine_print)) item('fact', `${name} condition not included`, `${x.point}${x.why ? ` (${x.why})` : ''}`, x.src);
    for (const x of list(b.live_only)) item('fact', `${name} said live not on the page`, `Said live but not on the page: ${x.claim}${x.tell ? `. ${x.tell}` : ''}`, x.src);
    for (const x of list(b.mixups)) item('ready', `${x.thinks}`, `Customers may think: ${x.thinks}. Actually: ${x.actually}. Say: ${x.say || ''}`, x.src);
    for (const x of list(b.questions)) if (x.a) item('ready', x.q, x.a, x.src);
    if (b.refund?.text) item('fact', `${name} refund money back`, b.refund.text, b.refund.src);
    if (b.join?.text) item('fact', `${name} how to join register link`, b.join.text, b.join.src);
    for (const x of list(b.links)) item('link', `${name} link ${x.label || ''}`, `${x.label}: ${x.url}`, x.src);
  }
  for (const r of rows(db, 'read')) {
    const pg = db.page[r.id];
    if (!pg || pg.hidden) continue;
    const pol = ['policy', 'help'].includes(pg.kind || r.kind);
    const base = { origin: pol ? 'policy' : 'page', campaign: pg.campaign || '', url: r.final_url || r.url, page: r.id };
    list(r.facts).forEach((f, i) => add({ ...base, key: `p:${r.id}:${i}`, type: 'pagefact', title: `${r.title || ''} ${f.k || ''}`, text: f.t, src: [`p:${r.id}:${i}`] }));
    chunkBlocks(r.blocks).forEach((t, i) => add({ ...base, key: `pt:${r.id}:${i}`, type: 'pagetext', title: r.title || '', text: t, src: [] }));
    list(r.more).forEach((m, j) => chunkBlocks(m.blocks).forEach((t, i) => add({ ...base, url: m.url, key: `pm:${r.id}:${j}:${i}`, type: 'pagetext', title: m.title || '', text: t, src: [] })));
    list(r.images).filter((i) => i.text && !i.praise).forEach((im, i) => add({ ...base, key: `pi:${r.id}:${i}`, type: 'pagetext', title: `${r.title || ''} picture`, text: im.text, src: [] }));
  }
  for (const h of rows(db, 'heard')) {
    const s = db.session[h.id];
    if (!s) continue;
    const base = { origin: 'live', campaign: s.campaign || '', session: h.id, url: s.replay_url };
    list(h.points).forEach((p, i) => add({ ...base, key: `h:${h.id}:${i}`, type: 'heard', title: `${s.title} ${p.k || ''}`, text: p.text, quote: p.said, at: p.t, src: [`h:${h.id}:${i}`] }));
  }
  for (const k of rows(db, 'script')) {
    const s = db.session[k.id];
    if (!s) continue;
    const base = { origin: 'live', campaign: s.campaign || '', session: k.id, url: s.replay_url, title: s.title };
    list(k.passages).forEach((p) => add({ ...base, key: `s:${k.id}:${p.id}`, type: 'script', text: p.text, at: p.t0, src: [] }));
    list(k.host).filter((m) => m.links?.length || m.text.length > 30).forEach((m, i) => add({ ...base, key: `m:${k.id}:${i}`, type: 'hostchat', title: `${s.title} posted in chat link`, text: m.text, at: m.t, src: [] }));
  }
  for (const t of list(db.pattern.all?.themes)) {
    if (t.usual) add({ key: `q:${t.id}`, type: 'ready', origin: 'senior', campaign: '', title: [t.theme, ...list(t.examples)].join(' / '), text: t.usual, src: [] });
  }
  return out;
}

export function chunkBlocks(blocks, size = 700) {
  const out = []; let cur = '';
  for (const b of list(blocks)) {
    const t = squash(b.t);
    if (!t) continue;
    if (cur && (cur.length + t.length > size || (b.h && b.h <= 2 && cur.length > 220))) { out.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + t;
  }
  if (cur) out.push(cur);
  return out;
}

// One line per note, the way the AI sees it
export function noteLine(n, i, db) {
  const camp = db.campaign[n.campaign]?.name;
  const where = { page: 'written on the page', live: n.at != null ? `said live at ${clock(n.at)}` : 'said live', senior: `confirmed by ${n.by || 'the team'}`, policy: 'policy', plan: 'calendar' };
  const os = list(n.origins).length ? n.origins : [n.origin];
  return `[${i}] (${os.map((o) => where[o]).join(' + ')}${camp ? `; ${clip(camp, 50)}` : ''}) ${n.type === 'ready' || n.type === 'answer' ? `Q: ${clip(n.title, 160)} A: ` : ''}${clip(n.text, 620)}${n.type === 'heard' && n.quote ? ` [his words: "${clip(n.quote, 120)}"]` : ''}`;
}
