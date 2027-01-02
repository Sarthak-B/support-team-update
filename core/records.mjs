// What the desk knows, and how it is laid out.
//
// Every record is one locked file on the repo's "data" branch: r/<collection>/<id>.json
// Two owners, never the same file, so the team and the agent can't overwrite each other:
//   team    setting campaign page session question answer update bank log
//   agent   read thumb script heard brief pattern job
import { clip, clock, squash } from './text.mjs';
import { linksOf } from './captions.mjs';
import { bareLink, linkId, linksIn, ownSite, slugWords, withoutLinks } from './links.mjs';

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
// "2 Jan", the way the AI sees when something was said or changed
export const shortDay = (v) => { const t = when(v); return t ? new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' }).format(t) : ''; };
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
    return { origin: 'live', text: p?.said || p?.text || '', at: p?.t, when: s?.start, name: s?.title || 'Session', session: a, url: s?.replay_url };
  }
  if (k === 'u') { const u = db.update[a]; return u && u.kind !== 'agent' ? { origin: 'senior', text: u.text, name: u.by, when: u.at } : null; }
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
// What matters most in a session, for support: what was offered and on what condition, before what was taught
export const KIND_RANK = ['offer', 'price', 'bonus', 'who', 'condition', 'refund', 'date', 'join', 'promise', 'link', 'contact', 'faq', 'other', 'agenda'];
export const bestPoints = (h, n) => list(h?.points).filter((p) => p.k !== 'agenda').sort((a, b) => (a.sure === false) - (b.sure === false) || KIND_RANK.indexOf(a.k) - KIND_RANK.indexOf(b.k)).slice(0, n);
// How much of a recording the agent has listened to itself, in minutes
export const minutesHeard = (k) => (list(k?.ears?.heard).length ? k.ears.heard.length * 10 : Math.round((k?.ears?.upTo || 0) / 60));
// Recordings nothing is known from yet, because the agent still has to listen to them
export const inLine = (db) => rows(db, 'script').filter((k) => k.ears?.left && !list(db.heard[k.id]?.points).length && db.session[k.id] && !db.session[k.id].hidden);
// What was learned from a session, in one line
export function sessionNews(db, id) {
  const s = db.session[id]; const h = db.heard[id]; const k = db.script[id]; const n = list(h?.points).length; const links = linksOf(k).filter((l) => l.by === 'team').length; const many = (x, one) => `${x} ${one}${x === 1 ? '' : 's'}`;
  const name = `“${clip(s.title, 60)}”${when(s.start) ? ` of ${shortDay(s.start)}` : ''}`; const what = `${many(n, 'thing')} support should know${links ? ` and ${many(links, 'link')} from the chat` : ''}.`;
  if (k?.ears?.left) return minutesHeard(k) ? `Listened to ${minutesHeard(k)} minutes of ${name} so far, the most important ones first: ${what}` : `Went through Zoom’s captions of ${name}: ${what}`;
  return n ? `Went through ${name}: ${what}` : `Went through ${name}. There was nothing in it that support needs to know.`;
}

// ---------------------------------------------------------------- every link the desk knows, once per campaign
// With all it is called: what was written next to it in a chat, the button on a page, what its own page says, what Sir was saying.
const around = (k, t) => { // what was being said when the link was posted
  const near = list(k.passages).filter((p) => p.t0 <= t + 15 && p.t1 >= t - 45 && !(k.unclear && !p.rec)).map((p) => p.text).join(' '); if (!near) return '';
  const at = Math.max(...['link', 'लिंक', 'click', 'क्लिक', 'chat', 'चैट'].map((w) => near.toLowerCase().lastIndexOf(w))); const from = at >= 0 ? Math.max(0, at - 90) : Math.max(0, near.length - 150);
  return squash(near.slice(from, from + 150)).replace(/^\S*\s/, '').replace(/\s\S*$/, '');
};
export function linkBook(db) {
  const book = new Map();
  const put = (campaign, url, name, seen, { first = false, src = [] } = {}) => {
    const key = bareLink(url || ''); if (!key || !/^https?:/i.test(url)) return null; const id = `${campaign || ''}|${key}`;
    let e = book.get(id); if (!e) book.set(id, (e = { id: linkId(url), key, url, campaign: campaign || '', names: [], seen: [], src: [], title: '', about: '' }));
    const n = clip(squash(name).replace(/\n/g, ' ').replace(/^[\s:,.–-]+|[\s:,.–-]+$/g, ''), 150); if (n && !e.names.some((x) => x.toLowerCase() === n.toLowerCase())) { if (first) e.names.unshift(n); else e.names.push(n); }
    if (seen) e.seen.push(seen); for (const c of list(src)) if (!e.src.includes(c)) e.src.push(c);
    return e;
  };
  for (const u of rows(db, 'update')) if (u.kind !== 'agent') for (const url of linksIn(u.text)) put(u.campaign, url, withoutLinks(u.text), { kind: 'team', by: u.by, when: u.at, src: `u:${u.id}` }, { src: [`u:${u.id}`] });
  for (const a of rows(db, 'answer')) for (const url of linksIn(a.a)) put(a.campaign, url, a.q, { kind: 'team', by: a.by, when: a.at, src: `a:${a.id}` }, { src: [`a:${a.id}`] });
  for (const b of rows(db, 'brief')) {
    for (const x of list(b.links)) if (!list(x.src).length || originsOf(db, x.src).length) put(b.id, x.url, x.label, { kind: 'brief' }, { src: x.src });
    for (const o of list(b.offers)) if (o.link && originsOf(db, o.src).length) put(b.id, o.link, o.name, { kind: 'brief' }, { src: o.src });
  }
  for (const k of rows(db, 'script')) {
    const s = db.session[k.id]; if (!s || s.hidden || s.status === 'cancelled') continue;
    for (const l of linksOf(k)) {
      const e = put(s.campaign, l.url, l.label, { kind: 'chat', session: k.id, when: s.start, at: k.chat?.clock ? null : l.t, by: l.by, n: l.n || 1, asked: l.asked || '', say: k.chat?.clock ? '' : around(k, l.t) }); if (!e) continue;
      if (!e.title && l.title) Object.assign(e, { title: l.title, about: l.about || '' }); if (l.gone) e.gone = true;
    }
  }
  for (const hd of rows(db, 'heard')) { // what the AI wrote about a link when it went through the session
    const s = db.session[hd.id]; if (!s || s.hidden || s.status === 'cancelled') continue;
    list(hd.points).forEach((p, i) => { const urls = linksIn(p.text); if (urls.length === 1) put(s.campaign, urls[0], withoutLinks(p.text), book.has(`${s.campaign || ''}|${bareLink(urls[0])}`) ? null : { kind: 'chat', session: hd.id, when: s.start, at: p.t, by: 'team', n: 1 }, { src: [`h:${hd.id}:${i}`] }); });
  }
  for (const r of rows(db, 'read')) {
    const pg = db.page[r.id]; if (!pg || pg.hidden) continue; const own = r.final_url || r.url;
    if (own) { const e = put(pg.campaign, own, '', { kind: 'site', page: r.id }); if (e && !e.title) Object.assign(e, { title: clip(r.title, 110), about: clip(r.description, 150) }); }
    for (const l of [...list(r.links), ...list(r.more).flatMap((m) => [{ text: m.from || '', url: m.url }, ...list(m.links)])]) if (!/^(mailto|tel|javascript):/i.test(l.url) && bareLink(l.url) !== bareLink(own || '')) put(pg.campaign, l.url, l.text, { kind: 'page', page: r.id, text: squash(l.text) });
    for (const m of list(r.more)) { const e = book.get(`${pg.campaign || ''}|${bareLink(m.url)}`); if (e && !e.title) e.title = clip(m.title, 110); }
  }
  for (const s of rows(db, 'session')) {
    if (s.hidden || s.status === 'cancelled') continue; const day = when(s.start) ? ` of ${shortDay(s.start)}` : '';
    for (const [url, what] of [[s.replay_url, 'Replay'], [s.join_url, 'Join link'], [s.page_url, 'Registration page']]) if (url) put(s.campaign, url, `${what} of “${clip(s.title, 60)}”${day}`, { kind: 'calendar', session: s.id, when: s.start }, { first: what === 'Replay' });
  }
  const same = new Map(); for (const e of book.values()) same.set(e.key, [...(same.get(e.key) || []), e]);
  for (const all of same.values()) for (const e of all) { // what is known about it in one campaign helps in the others
    const t = all.find((x) => x.title); if (!e.title && t) Object.assign(e, { title: t.title, about: t.about }); if (all.some((x) => x.gone)) e.gone = true;
    e.also = all.length > 1 ? [...new Set(all.filter((x) => x !== e).flatMap((x) => x.names))].filter((n) => !e.names.includes(n)).slice(0, 3) : [];
    // posted only by someone whose name the desk doesn't know, and not a page of ours: to be looked at before it is sent
    e.loose = !ownSite(e.url) && !all.some((x) => x.src.length || x.seen.some((y) => y.kind !== 'chat' || y.by === 'team'));
  }
  return [...book.values()];
}
// The same few at the bottom of every page. They are found by their own name, not by the page's.
const SMALL = /\b(terms|privacy|disclaimer|dpa|cookies?|gdpr|data processing|copyright)\b/i;
function linkNote(e, db) {
  const rank = { team: 0, chat: 1, page: 2, site: 2, brief: 3, calendar: 4 }; const r = (x) => (x.kind === 'chat' && x.by !== 'team' ? 2.5 : rank[x.kind]);
  const seen = [...e.seen].sort((a, b) => r(a) - r(b) || when(b.when) - when(a.when)); const best = seen[0] || { kind: 'brief' }; const chats = seen.filter((x) => x.kind === 'chat'); const s = db.session[best.session]; const page = best.page || (best.kind === 'brief' ? seen.find((x) => x.page)?.page : ''); const rd = db.read[page];
  const names = e.names.length ? e.names : e.also; const small = SMALL.test(`${names.slice(0, 2).join(' ')} ${slugWords(e.url)}`); const weak = !names[0] || names[0].length < 24; const say = weak && chats.find((x) => x.say)?.say; const asked = !names.length && chats.find((x) => x.asked)?.asked;
  const origin = { team: 'senior', chat: 'live', page: 'page', site: 'page', calendar: 'plan', brief: originsOf(db, e.src)[0] || 'page' }[best.kind];
  const more = [e.gone && 'this page no longer opens', e.title && names.length && !names.slice(0, 2).includes(e.title) && `it opens “${e.title}”`, e.about && clip(e.about, 110), say && `Sir was saying just then: “${say}”`, asked && `people had just asked: “${clip(asked, 110)}”`].filter(Boolean).join('; ');
  const text = `${names.slice(0, 2).join(' / ') || e.title || 'Nothing was written next to it'}: ${e.url}${more ? ` (${more})` : ''}`;
  return {
    key: `l:${e.campaign || 'all'}:${e.id}`, type: 'link', link: e.url, origin: origin === 'page' && ['policy', 'help'].includes(db.page[page]?.kind || rd?.kind) ? 'policy' : origin, campaign: e.campaign, title: names[0] || e.title || slugWords(e.url) || e.key, text, from: best.kind, src: e.src,
    hint: [...new Set([...names.slice(2), ...e.also, slugWords(e.url), ...chats.slice(0, 3).flatMap((x) => [db.session[x.session]?.title, x.say, x.asked]), ...(small ? [] : seen.filter((x) => x.page).slice(0, 3).flatMap((x) => [db.read[x.page]?.title, slugWords(db.page[x.page]?.url || '')])), s?.title, db.campaign[e.campaign]?.name, 'link'])].filter(Boolean).join(' '),
    opens: e.title, about: e.about, ...(small ? { small } : {}), ...(e.gone ? { gone: true } : {}), ...(e.loose ? { loose: true } : {}), ...(best.session ? { session: best.session } : {}), ...(page ? { page } : {}), ...(best.at != null ? { at: best.at } : {}), by: best.kind === 'team' ? best.by : '', when: best.when || chats[0]?.when,
    url: best.kind === 'chat' ? s?.replay_url : rd?.final_url || rd?.url, times: chats.reduce((n, x) => n + (x.n || 1), 0), places: new Set(chats.map((x) => x.session)).size, button: best.text || '',
  };
}

const inQuotes = (lines, n) => list(lines).slice(0, n).map((t) => `“${clip(t, 130)}”`).join(', ');
export function notesOf(db, { now = Date.now() } = {}) {
  const out = [];
  const add = (n) => { const text = squash(n.text); if (text && !(n.campaign && db.campaign[n.campaign]?.hidden) && !(n.session && db.session[n.session]?.hidden)) out.push({ ...n, text, n: out.length }); };
  const campName = (id) => db.campaign[id]?.name || '';
  // a webinar that is held again and again under the same name: 0 is its newest edition, 1 the one before
  const series = new Map(); const turn = new Map();
  for (const s of rows(db, 'session').filter((x) => x.status !== 'cancelled' && (db.heard[x.id] || db.script[x.id])).sort((a, b) => when(b.start) - when(a.start))) { const k = `${s.campaign || ''}|${squash(s.title).toLowerCase()}`; turn.set(s.id, series.get(k) || 0); series.set(k, turn.get(s.id) + 1); }

  for (const a of rows(db, 'answer')) {
    if (a.until && when(a.until) < now) continue;
    add({ key: `a:${a.id}`, type: 'answer', origin: 'senior', campaign: a.campaign || '', title: [a.q, ...list(a.also)].join(' / '), text: a.a, by: a.by, when: a.at, src: [`a:${a.id}`] });
  }
  // Nothing under Updates is only for show. What the team posts is a note, and so is every page that changed;
  // what the agent learned in a session follows below, point by point and as a summary.
  const changed = new Map();
  for (const u of rows(db, 'update')) {
    if (u.kind !== 'agent') { add({ key: `u:${u.id}`, type: 'update', origin: 'senior', campaign: u.campaign || '', title: `Update ${campName(u.campaign)}`, text: u.text, by: u.by, when: u.at, src: [`u:${u.id}`] }); continue; }
    if (u.changed && db.page[u.page] && !db.page[u.page].hidden && now - when(u.at) < 30 * DAY && when(u.at) > when(changed.get(u.page)?.at)) changed.set(u.page, u);
  }
  for (const u of changed.values()) {
    const r = db.read[u.page]; const pg = db.page[u.page]; const { added, gone } = u.changed;
    add({ key: `u:${u.id}`, type: 'change', origin: ['policy', 'help'].includes(pg.kind || r?.kind) ? 'policy' : 'page', campaign: pg.campaign || '', page: u.page, url: r?.final_url || pg.url, when: u.at, src: [],
      title: `${r?.title || ''} page changed`, text: [`The page “${clip(r?.title || pg.url, 60)}” changed.`, list(added).length && `Now it says ${inQuotes(added, 6)}.`, list(gone).length && `It no longer says ${inQuotes(gone, 6)}.`].filter(Boolean).join(' ') });
  }
  for (const s of rows(db, 'session')) {
    if (s.status === 'cancelled') continue;
    add({ key: `n:${s.id}`, type: 'calendar', origin: 'plan', campaign: s.campaign || '', hint: slugWords(s.page_url || ''), title: `${s.title} ${campName(s.campaign)} ${sessionState(s, now) === 'done' ? 'date replay recording link' : 'date time schedule join link'}`, session: s.id, src: [`n:${s.id}`],
      text: `${sessionLine(s, now)}${sessionState(s, now) === 'done' && !list(db.heard[s.id]?.points).length ? ' What was said in it isn’t in these notes yet.' : ''}`,
      near: when(s.start) ? 1 / (1 + Math.abs(when(s.start) - now) / (4 * DAY)) : 0, days: daysFrom(s.start, now) });
  }
  for (const c of rows(db, 'campaign')) {
    if (c.note) add({ key: `c:${c.id}`, type: 'note', origin: 'senior', campaign: c.id, title: `${c.name} notes`, text: c.note, by: c.by, when: c.note_at, src: [] });
  }
  for (const b of rows(db, 'brief')) {
    const c = b.id; const name = campName(c);
    const item = (type, title, text, src) => {
      const codes = list(src); const os = originsOf(db, codes); const found = codes.map((x) => resolve(db, x)).filter(Boolean);
      if (codes.length && !found.length) return; // it rested on an update or page that was removed since
      add({ key: `b:${c}:${type}:${out.length}`, type, origin: os[0] || 'page', origins: os, campaign: c, title: `${title}`, text, src: codes, at: found.find((r) => r.at)?.at, made: b.made_at, when: found.map((r) => r.when).filter(Boolean).sort().at(-1) });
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
  }
  for (const r of rows(db, 'read')) {
    const pg = db.page[r.id];
    if (!pg || pg.hidden) continue;
    const pol = ['policy', 'help'].includes(pg.kind || r.kind);
    const base = { origin: pol ? 'policy' : 'page', campaign: pg.campaign || '', url: r.final_url || r.url, page: r.id, hint: slugWords(pg.url || '') };
    list(r.facts).forEach((f, i) => add({ ...base, key: `p:${r.id}:${i}`, type: 'pagefact', title: `${r.title || ''} ${f.k || ''}`, text: f.t, src: [`p:${r.id}:${i}`] }));
    chunkBlocks(r.blocks).forEach((t, i) => add({ ...base, key: `pt:${r.id}:${i}`, type: 'pagetext', title: r.title || '', text: t, src: [] }));
    list(r.more).forEach((m, j) => chunkBlocks(m.blocks).forEach((t, i) => add({ ...base, url: m.url, key: `pm:${r.id}:${j}:${i}`, type: 'pagetext', title: m.title || '', text: t, src: [] })));
    list(r.images).filter((i) => i.text && !i.praise).forEach((im, i) => add({ ...base, key: `pi:${r.id}:${i}`, type: 'pagetext', title: `${r.title || ''} picture`, text: im.text, src: [] }));
  }
  for (const h of rows(db, 'heard')) {
    const s = db.session[h.id];
    if (!s) continue;
    const base = { origin: 'live', campaign: s.campaign || '', session: h.id, url: s.replay_url, when: s.start, turn: turn.get(h.id) || 0 };
    const k = db.script[h.id]; const guessed = k?.unclear && !minutesHeard(k); // only Zoom's captions, and those missed the Hindi
    list(h.points).forEach((p, i) => add({ ...base, key: `h:${h.id}:${i}`, type: 'heard', title: `${s.title} ${p.k || ''}`, text: p.text, quote: p.said, at: p.t, src: [`h:${h.id}:${i}`], ...(p.sure === false || guessed ? { rough: true } : {}) }));
    // "what did Sir say yesterday?" is answered from the whole session, not from one point of it
    const main = bestPoints(h, 5).filter((p) => p.sure !== false); const about = list(h.about).map(squash).filter(Boolean);
    if (main.length || about.length) add({ ...base, key: `d:${h.id}`, type: 'digest', title: `${s.title} ${campName(s.campaign)} webinar session summary what was covered and told`, days: daysFrom(s.start, now), src: [],
      text: [`“${clip(s.title, 60)}”, ${showDate(s.start)}.`, about.length && `About: ${clip(about.join(' '), 190).replace(/[.…]?$/, '.')}`, main.length && `Main points: ${main.map((p) => clip(p.text, 105).replace(/\.$/, '')).join('; ')}.`].filter(Boolean).join(' ') });
  }
  for (const k of rows(db, 'script')) {
    const s = db.session[k.id];
    if (!s) continue;
    const base = { origin: 'live', campaign: s.campaign || '', session: k.id, url: s.replay_url, title: s.title, when: s.start, turn: turn.get(k.id) || 0 };
    list(k.passages).forEach((p) => add({ ...base, key: `s:${k.id}:${p.id}`, type: 'script', text: p.text, at: p.t0, src: [], ...(k.unclear && !p.rec && p.t0 >= (k.ears?.upTo || 0) ? { rough: true } : {}) }));
    list(k.host).forEach((m, i) => !m.private && withoutLinks(m.text).length > 30 && add({ ...base, key: `m:${k.id}:${i}`, type: 'hostchat', title: `${s.title} posted in chat`, text: m.text, at: m.t, src: [] }));
  }
  for (const e of linkBook(db)) add(linkNote(e, db));
  for (const t of list(db.pattern.all?.themes)) {
    if (t.usual) add({ key: `q:${t.id}`, type: 'ready', origin: 'senior', campaign: '', title: [t.theme, ...list(t.examples)].join(' / '), text: t.usual, src: [] });
  }
  return out;
}

// Days between today and a date in India: -1 was yesterday
const daysFrom = (v, now) => (when(v) ? Math.round((Date.parse(dayKey(when(v))) - Date.parse(dayKey(now))) / DAY) : null);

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

// The updates, sessions and pages a reply rested on, so the team can see that they are in use
export function sourcesOf(n) {
  const out = new Set(/^[uac]:/.test(n.key) ? [n.key] : []);
  if (n.session && n.type !== 'calendar') out.add(`s:${n.session}`);
  if (n.page) out.add(`p:${n.page}`);
  for (const c of list(n.src)) { const [k, a] = c.split(':'); if (k !== 'n') out.add(`${k === 'h' ? 's' : k}:${a}`); }
  return [...out];
}

// Where a link was given, in words: for the AI and for the screen
export function linkPlace(n, db, screen = false) {
  const on = shortDay(n.when) && ` on ${shortDay(n.when)}`; const s = db.session[n.session]; const more = n.places > 1 ? `, and in ${n.places - 1} other ${n.places === 2 ? 'session' : 'sessions'}` : '';
  return {
    chat: `posted in the chat of “${clip(s?.title || 'a session', 50)}”${on}${n.at != null ? ` at ${clock(n.at)}` : ''}${n.loose && !screen ? ' by someone who may be an attendee' : ''}${more}`, team: `shared by ${n.by || 'the team'}${on}`,
    page: `${n.button ? 'a button or link' : 'linked'} on the page “${clip(db.read[n.page]?.title || 'a page', 50)}”`, site: 'a page of ours', calendar: 'from the calendar', brief: `from the brief of ${clip(db.campaign[n.campaign]?.name || 'a campaign', 50)}`,
  }[n.from] || 'a link';
}

// One line per note, the way the AI sees it: where it comes from, when, and what it says
export function noteLine(n, i, db) {
  const about = db.campaign[n.campaign]?.name || (n.origin === 'live' && db.session[n.session]?.title); const on = shortDay(n.when) && ` on ${shortDay(n.when)}`;
  const where = {
    page: n.type === 'change' ? `changed${on}` : 'written on the page', policy: n.type === 'change' ? `policy, changed${on}` : 'policy', plan: 'calendar',
    live: `said live${on}${n.at != null ? ` at ${clock(n.at)}` : ''}${n.rough ? ', rough captions' : ''}`, senior: `confirmed by ${n.by || 'the team'}${on}`,
  };
  const os = list(n.origins).length ? n.origins : [n.origin];
  if (n.type === 'link') return `[${i}] (link, ${linkPlace(n, db)}) ${clip(n.text, 620)}`;
  return `[${i}] (${n.news ? 'latest update, ' : ''}${os.map((o) => where[o]).join(' + ')}${about ? `; ${clip(about, 50)}` : ''}) ${n.type === 'ready' || n.type === 'answer' ? `Q: ${clip(n.title, 160)} A: ` : ''}${clip(n.text, 620)}${n.type === 'heard' && n.quote ? ` [his words: "${clip(n.quote, 120)}"]` : ''}`;
}
