import { copyText, h, icon, paint, raw, toast, when as show } from './lib/dom.js';
import { desk, resume, sync, signOut, setMe, local, nudgeWatch, activeJobs, remove } from './lib/desk.js';
import { flush } from './lib/answer.js';
import { resolve } from '../core/records.mjs';
import * as ask from './views/ask.js';
import * as calendar from './views/calendar.js';
import * as campaigns from './views/campaigns.js';
import * as questions from './views/questions.js';
import * as past from './views/past.js';
import * as updates from './views/updates.js';
import * as guide from './views/guide.js';
import * as admin from './views/admin.js';
import * as door from './views/door.js';
import { sheet as sheetOf } from './views/parts.js';

const LOGO = '%LOGO%';
const VIEWS = { ask, calendar, campaigns, questions, past, updates, guide, admin, more: { view: more, actions: {} } };
const NAV = [['ask', 'Ask'], ['calendar', 'Calendar'], ['campaigns', 'Campaigns'], ['questions', 'Questions'], ['updates', 'Updates'], ['past', 'Past queries'], ['guide', 'How it works']];
const ICON = { ask: 'ask', calendar: 'calendar', campaigns: 'campaign', questions: 'questions', updates: 'updates', past: 'past', guide: 'guide', more: 'more', admin: 'gear' };

// The desk usually lives in a frame on a FlexiFunnels page; the address bar belongs to that page
const host = (() => { try { return window.parent.location.href ? window.parent : window; } catch { return window; } })();
const root = document.getElementById('app'); const over = document.getElementById('over');
let inside = false; let route = { view: 'ask', id: '' }; let sheetNow = null; let asking = null; let back = null;

const counts = () => ({ questions: questions.openQuestions().length, updates: updates.fresh() });
function more() { const c = counts(); return h`<div class="head"><h1>More</h1></div><div class="nav" style="max-width:520px">${[['updates', 'Updates'], ['past', 'Past queries'], ['guide', 'How it works']].map(([k, t]) => h`<button type="button" data-do="go" data-view="${k}">${icon(ICON[k])}<span>${t}</span>${show(c[k], () => h`<span class="count">${c[k]}</span>`)}</button>`)}<button type="button" data-do="theme">${icon(theme() === 'dark' ? 'sun' : 'moon')}<span>${theme() === 'dark' ? 'Light look' : 'Dark look'}</span></button><button type="button" data-do="rename">${icon('person')}<span>${desk.me?.name}</span></button><button type="button" data-do="sign-out">${icon('out')}<span>Sign out</span></button></div>`; }

function frame() {
  const c = counts(); const busy = activeJobs().filter((j) => j.kind !== 'ask').length;
  const item = ([k, t]) => h`<button type="button" data-do="go" data-view="${k}" aria-label="${t}" title="${t}" ${raw(route.view === k ? 'aria-current="page"' : '')}>${icon(ICON[k])}<span>${t}</span>${show(c[k], () => h`<span class="count">${c[k]}</span>`)}</button>`;
  return h`<div class="desk"><aside class="rail"><button type="button" class="brand" data-do="brand"><img src="${LOGO}" alt=""><span>Support Desk<small>FlexiFunnels</small></span></button><nav class="nav" aria-label="Main">${NAV.map(item)}</nav>
    <div class="rail-foot nav">${show(busy, () => h`<button type="button" data-do="go" data-view="updates">${raw('<span class="spin"></span>')}<span>Agent at work</span></button>`)}<button type="button" data-do="theme" title="Switch the look">${icon(theme() === 'dark' ? 'sun' : 'moon')}<span>${theme() === 'dark' ? 'Light look' : 'Dark look'}</span></button><button type="button" data-do="rename" title="Change your name">${icon('person')}<span>${desk.me?.name}</span></button><button type="button" data-do="sign-out" title="Sign out">${icon('out')}<span>Sign out</span></button></div></aside>
  <main class="main"><div class="wrap" data-key="${route.view}${route.id}">
    ${show(desk.stale === 'changed', () => h`<p class="banner bad">${icon('warn')}The desk’s passcode or key was changed.<button type="button" class="btn sm" data-do="sign-out">Sign in again</button></p>`)}${show(desk.stale === 'key' && route.view !== 'admin', () => h`<p class="banner bad">${icon('warn')}GitHub no longer accepts the desk’s key, so nothing can be saved. The admin can add a new one.<button type="button" class="btn sm" data-do="go" data-view="admin">Open Admin</button></p>`)}${show(desk.offline && !desk.stale, () => h`<p class="banner">${icon('warn')}${desk.offline} You’re seeing the last saved version.</p>`)}
    ${desk.ready || route.view === 'guide' ? VIEWS[route.view].view(app, route.id) : h`<div class="loading">${raw('<span class="spin" style="width:26px;height:26px"></span>')}<p>Getting the latest notes</p></div>`}</div></main>
  <nav class="tabs" aria-label="Main">${[...NAV.slice(0, 4), ['more', 'More']].map(([k, t]) => { const on = route.view === k || (k === 'more' && ['updates', 'past', 'guide', 'admin'].includes(route.view)); const n = k === 'more' ? c.updates : c[k]; return h`<button type="button" data-do="go" data-view="${k}" ${raw(on ? 'aria-current="page"' : '')}>${icon(ICON[k])}<span>${t}</span>${show(n, () => h`<span class="count">${n}</span>`)}</button>`; })}</nav></div>`;
}

export const app = {
  draw() {
    paint(root, inside ? frame() : door.view(LOGO));
    if (typeof sheetNow === 'function') { const s = sheetNow(); if (s) paint(over, s); else app.close(); }
    try { const n = inside ? counts().questions : 0; host.document.title = `${n ? `(${n}) ` : ''}Support Desk | FlexiFunnels`; } catch { /* not ours to change */ }
  },
  enter() { inside = true; readRoute(); app.draw(); sync().then(() => { app.draw(); nudgeWatch(); }); },
  go(view, id = '') {
    app.close(); if (!VIEWS[view]) view = 'ask'; if (view !== 'admin') admin.lock();
    const moved = route.view !== view || route.id !== id; route = { view, id };
    if (view === 'updates') setTimeout(() => { local.set('seen', new Date().toISOString()); app.draw(); }, 2500);
    try { const to = `#/${view}${id ? `/${id}` : ''}`; if (host.location.hash !== to) host.history.pushState(null, '', to); } catch { /* no address bar here */ }
    app.draw(); if (moved) window.scrollTo(0, 0);
  },
  sheet(s) {
    if (!sheetNow) back = document.activeElement;
    sheetNow = typeof s === 'function' ? s : () => null; const html = typeof s === 'function' ? s() : s; if (!html) return;
    if (typeof s !== 'function') sheetNow = 'still';
    over.innerHTML = ''; paint(over, html); document.documentElement.style.overflow = 'hidden';
    setTimeout(() => { if (matchMedia('(min-width:721px)').matches) (over.querySelector('.in input:not([type=file]), .in textarea') || over.querySelector('.sheet button'))?.focus({ preventScroll: true }); }, 30);
  },
  close() { if (!sheetNow) return; sheetNow = null; over.innerHTML = ''; document.documentElement.style.overflow = ''; asking?.(''); asking = null; back?.isConnected && back.focus({ preventScroll: true }); back = null; },
  sure(el, text) { if (el.dataset.sure) return true; const was = el.innerHTML; el.dataset.sure = '1'; el.textContent = text; setTimeout(() => { if (el.isConnected && el.dataset.sure) { delete el.dataset.sure; el.innerHTML = was; } }, 3200); return false; },
  ask(title, text) { return new Promise((ok) => { app.sheet(sheetOf({ title, sub: text, body: h`<form class="form" id="askit" data-do="told"><label class="field"><span>${title}</span><input type="password" name="v" autocomplete="off" required></label></form>`, foot: h`<button class="btn go" form="askit">Continue</button>` })); asking = ok; }); },
  resolve: (code) => resolve(desk.db, code), remove, run: (name, el, files) => ACT[name]?.(app, el || document.body, files),
};

const theme = () => document.documentElement.dataset.theme || 'dark';
let taps = [];
const ACT = {
  ...door.actions, ...ask.actions, ...calendar.actions, ...campaigns.actions, ...questions.actions, ...past.actions, ...updates.actions, ...guide.actions, ...admin.actions,
  go: (a, el) => a.go(el.dataset.view, el.dataset.id || ''), close: (a) => a.close(),
  copy: (a, el) => copyText(el.dataset.text, el.dataset.said),
  theme(a) { const t = theme() === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; local.set('theme', t); a.draw(); },
  told(a, el) { const v = new FormData(el).get('v'); const ok = asking; asking = null; a.close(); ok?.(v); },
  rename(a) { a.sheet(sheetOf({ title: 'Your name', sub: 'Shown next to what you ask and answer.', body: h`<form class="form" id="nm" data-do="save-name"><label class="field"><span>Name</span><input type="text" name="name" required value="${desk.me?.name}"></label></form>`, foot: h`<button class="btn go" form="nm">Save</button>` })); },
  'save-name'(a, el) { const name = new FormData(el).get('name').trim(); if (name) { local.set('name', name); setMe({ name }); } a.close(); a.draw(); },
  'sign-out'(a) { flush(); signOut(); inside = false; desk.stale = false; door.D.error = ''; door.knock(a); },
  brand(a) { const t = Date.now(); taps = [...taps.filter((x) => t - x < 2600), t]; if (taps.length >= 5) { taps = []; a.go('admin'); } else a.go('ask'); },
};

// ---------------------------------------------------------------- taps, typing, dropped files
const act = (name, el, ev, files) => { const fn = ACT[name]; if (!fn) return; Promise.resolve(fn(app, el, files)).catch((e) => toast(e.message || 'That didn’t work', 'bad')); ev?.preventDefault?.(); };
document.addEventListener('click', (e) => { const el = e.target.closest('[data-do]'); if (el && el.tagName !== 'FORM') act(el.dataset.do, el, el.tagName === 'A' ? null : e); });
document.addEventListener('submit', (e) => { const f = e.target.closest('form[data-do]'); e.preventDefault(); if (f) act(f.dataset.do, f); });
document.addEventListener('input', (e) => { const el = e.target.closest('[data-input]'); if (el) act(el.dataset.input, el); });
document.addEventListener('change', (e) => { const el = e.target.closest('[data-change]'); if (el) act(el.dataset.change, el); });
for (const t of ['dragover', 'dragleave', 'drop']) document.addEventListener(t, (e) => {
  const el = e.target.closest?.('[data-drop]'); if (t !== 'dragleave') e.preventDefault();
  document.querySelectorAll('.drop.over').forEach((d) => d.classList.remove('over'));
  if (el && t === 'dragover') el.classList.add('over');
  if (el && t === 'drop' && e.dataTransfer.files.length) act(el.dataset.drop, el, null, [...e.dataTransfer.files]);
});
let typed = '';
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { app.close(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { const f = e.target.closest?.('form[data-do]'); if (f) { e.preventDefault(); f.requestSubmit(); } return; }
  if (e.key === 'Tab' && sheetNow) { const f = [...over.querySelectorAll('button, [href], input, select, textarea, summary')].filter((x) => x.offsetParent && !x.disabled); if (f.length) { if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); } } return; }
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
  typed = (typed + e.key.toLowerCase()).slice(-5); if (inside && typed === 'admin') { typed = ''; app.go('admin'); }
});

// ---------------------------------------------------------------- the address bar
function readRoute() { let m = null; try { m = host.location.hash.match(/^#\/(\w+)(?:\/([\w-]+))?/); } catch { /* none */ } route = m && VIEWS[m[1]] ? { view: m[1], id: m[2] || '' } : { view: 'ask', id: '' }; }
try { host.addEventListener('popstate', () => { if (inside) { readRoute(); app.close(); app.draw(); } }); } catch { /* none */ }

// ---------------------------------------------------------------- staying up to date
let drawn = 0;
desk.on(() => { if (drawn) return; drawn = requestAnimationFrame(() => { drawn = 0; app.draw(); }); });
setInterval(() => { if (inside && !document.hidden && Date.now() - desk.lastSync > (activeJobs().length ? 7000 : 20000)) sync(); }, 4000);
setInterval(() => { if (inside && !document.hidden) { app.draw(); nudgeWatch(); } }, 10 * 60000);
document.addEventListener('visibilitychange', () => { if (!inside) return; if (document.hidden) flush(); else sync(); });
window.addEventListener('online', () => inside && sync());

document.documentElement.dataset.theme = local.get('theme') || 'dark';
app.draw();
resume().catch(() => false).then((ok) => (ok ? app.enter() : door.knock(app)));
