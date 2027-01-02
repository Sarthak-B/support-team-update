// Pieces several screens share.
import { h, icon, raw, when as show, href, linkify } from '../lib/dom.js';
import { desk, jobFor, PHASES } from '../lib/desk.js';
import { ORIGIN, dayKey, rows, when, showDate, showTime, sessionState, campaignState, resolve, byStart, linkPlace } from '../../core/records.mjs';
import { linkOf } from '../../core/reply.mjs';
import { slugWords } from '../../core/links.mjs';
import { clock, clip } from '../../core/text.mjs';

export const list = (x) => (Array.isArray(x) ? x : []);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const pick = (col, test) => rows(desk.db, col).filter(test || (() => true));
export const settings = () => desk.db.setting.main || {};
export const seniors = () => (list(settings().seniors).length ? settings().seniors : ['Arman sir', 'Saurabh sir', 'Marketing']);
export const campaignName = (id) => desk.db.campaign[id]?.name || '';

export const hasAi = () => !!(desk.bundle?.groq || desk.bundle?.claude);
// Says that the AI answers from this, and how often it already did
export const inUse = (n = 0) => show(hasAi(), () => h`<p class="use">${icon('check')}<span>The AI uses this${show(n, () => h`, in <b class="num">${n}</b> ${n === 1 ? 'reply' : 'replies'} so far`)}</span></p>`);

export const origin = (o) => h`<span class="origin o-${o}">${ORIGIN[o] || ''}</span>`;
export function ago(v) {
  const t = when(v); if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  if (m < 60 * 22) return `${plural(Math.round(m / 60), 'hour')} ago`;
  const d = Math.round(m / 1440); return d <= 1 ? 'yesterday' : d < 8 ? `${d} days ago` : showDate(v, { year: d > 300 });
}
export function until(v) {
  const m = Math.round((when(v) - Date.now()) / 60000);
  if (m < 0) return ''; if (m < 60) return `in ${m} min`; if (m < 720) return `in ${plural(Math.round(m / 60), 'hour')}`;
  const d = Math.round((Date.parse(dayKey(when(v))) - Date.parse(dayKey(Date.now()))) / 86400000);
  return d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`;
}
export const dayTime = (s) => (when(s.start) ? `${showDate(s.start)}${/T00:00/.test(s.start) ? '' : `, ${showTime(s.start)}`}` : 'Date not set');

const LAST = { upcoming: 'Coming up', on: 'Running', ended: 'Ended' };
export const campaignPill = (c) => { const s = campaignState(c, desk.db); return h`<span class="pill ${s === 'ended' ? '' : 'on'}">${LAST[s]}</span>`; };
export const campaigns = () => {
  const rank = { on: 0, upcoming: 1, ended: 2 };
  return pick('campaign', (c) => !c.hidden).sort((a, b) => rank[campaignState(a, desk.db)] - rank[campaignState(b, desk.db)] || when(b.created_at) - when(a.created_at));
};
export const campaignOptions = (chosen, first = 'Any campaign') => h`<option value="">${first}</option>${campaigns().map((c) => h`<option value="${c.id}" ${raw(c.id === chosen ? 'selected' : '')}>${clip(c.name, 48)}</option>`)}`;

export const copyBtn = (text, label = 'Copy', said = 'Copied', cls = 'sm') => h`<button type="button" class="btn ${cls}" data-do="copy" data-text="${text}" data-said="${said}">${icon('copy')}${label}</button>`;
export const openLink = (url, label) => h`<a href="${href(url)}" target="_blank" rel="noopener noreferrer">${label || clip(String(url).replace(/^https?:\/\/(www\.)?/, ''), 52)}</a>`;

// One source in full: who said it, when, and the exact words
export function source(s) {
  if (!s) return '';
  const q = s.quote || s.text || '';
  return h`<li class="src o-${s.origin}"><div class="meta">${origin(s.origin)}${show(s.at != null && s.origin === 'live', () => h`<span class="num">at ${clock(s.at)}</span>`)}<span>${clip(s.name || '', 70)}</span>${show(s.when, () => h`<span>${ago(s.when)}</span>`)}</div>
    <p>${linkify(clip(s.text || q, 420))}</p>${show(s.quote && s.quote !== s.text, () => h`<p class="said">“${clip(s.quote, 220)}”</p>`)}
    ${show(s.url || s.session, () => h`<div class="meta">${show(s.url, () => openLink(s.url, s.origin === 'live' ? 'Open the replay' : 'Open the page'))}${show(s.session && desk.db.session[s.session], () => h`<button type="button" class="btn sm quiet flush" data-do="session" data-id="${s.session}">See the session</button>`)}</div>`)}</li>`;
}
export function sourceOfNote(n) {
  const db = desk.db;
  const name = n.session ? db.session[n.session]?.title : n.page ? db.read[n.page]?.title : n.by || campaignName(n.campaign) || (n.type === 'calendar' ? 'Calendar' : '');
  const first = list(n.src).map((c) => resolve(db, c)).find(Boolean);
  return { origin: n.origin, text: n.type === 'ready' || n.type === 'answer' ? n.text : n.text, quote: n.quote || (first && first.text !== n.text ? first.text : ''), at: n.at ?? first?.at, name: name || first?.name, url: n.url || first?.url, when: n.when, session: n.session || first?.session };
}
// One link: what it is, where it goes, what it opens and where it was given
export function linkRow(n, mark = '', act = '') {
  const url = linkOf(n); const name = n.type === 'link' ? clip(n.title, 90) : clip(String(n.title || '').split(' / ')[0], 90); const place = n.type === 'link' ? linkPlace(n, desk.db, true) : '';
  return h`<li class="o-${n.origin}"><div><b>${name || slugWords(url)}</b> ${mark}<a class="to" href="${href(url)}" target="_blank" rel="noopener noreferrer">${clip(String(url).replace(/^https?:\/\/(www\.)?/, ''), 64)}</a>
    <p class="soft small">${show(n.opens && n.opens !== n.title, () => h`It opens “${clip(n.opens, 90)}”. `)}${place ? `${place[0].toUpperCase()}${place.slice(1)}.` : ''}</p>${show(n.gone, () => h`<p class="small no">This page doesn’t open any more.</p>`)}${show(n.loose, () => h`<p class="small warned">Open it first. The desk doesn’t know who posted it.</p>`)}</div>
    <div class="acts">${act}${copyBtn(url, 'Copy', 'Link copied')}</div></li>`;
}
// Small marks that open the exact words behind a line of a brief
export function marks(codes) {
  const found = list(codes).map((c) => [c, resolve(desk.db, c)]).filter(([, r]) => r);
  const by = new Map();
  for (const [c, r] of found) { const k = r.origin; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
  return h`<span class="codes">${[...by].map(([o, cs]) => h`<button type="button" data-do="words" data-codes="${cs.join(' ')}" title="See the exact words">${origin(o)}</button>`)}</span>`;
}

const DOING = {
  page: ['Opening the page', 'Reading everything on it', 'Saving for the team'], watch: ['Asking Zoom for new recordings', 'Going through what’s new', 'Saving for the team'],
  session: ['Getting the captions', 'Going through what Sir said', 'Saving for the team'], campaign: ['Gathering what we know', 'Writing the brief', 'Saving for the team'],
  bank: ['Gathering the questions', 'Finding the patterns', 'Saving for the team'], ask: ['Gathering what we know', 'Claude is reading the whole campaign', 'Bringing the reply back'], check: ['Asking Zoom', 'Asking Claude and Groq', 'Noting the results'],
};
export function progress(j) {
  if (!j) return '';
  const names = DOING[j.kind] || PHASES; const at = j.status === 'running' ? Math.max(0, j.phase ?? 0) : -1;
  return h`<div class="run" role="status"><div class="line"><b>${j.what || 'The agent is working'}</b>${show(j.by && j.by !== desk.me?.name, () => h`<span class="soft small">started by ${j.by}</span>`)}</div>
    <ol>${names.map((n, i) => h`<li class="${i < at ? 'did' : i === at ? 'doing' : ''}">${i < at ? icon('check') : i === at ? raw('<span class="spin"></span>') : ''}${n}</li>`)}</ol>
    ${show(at < 0, () => h`<p class="soft small">Waking up the agent. This usually takes half a minute.</p>`)}</div>`;
}
export const progressFor = (id) => progress(jobFor(id));

export const empty = (title, text, acts = '') => h`<div class="empty"><h2>${title}</h2><p>${text}</p>${show(acts, () => h`<div class="acts">${acts}</div>`)}</div>`;
export const sheet = ({ title, sub = '', body, foot = '' }) => h`<div class="veil" data-do="close"></div><section class="sheet" role="dialog" aria-modal="true" aria-label="${title}"><header><div><h2>${title}</h2>${show(sub, () => h`<p>${sub}</p>`)}</div><button type="button" class="icon-btn" data-do="close" aria-label="Close">${icon('close')}</button></header><div class="in">${body}</div>${show(foot, () => h`<footer>${foot}</footer>`)}</section>`;
export const notSaved = (e) => (e?.kind === 'offline' ? 'Not saved. Check the internet and try again.' : e?.message || 'Not saved. Try again.');
export { byStart, sessionState, campaignState };
