// Calendar: what is coming, what has happened, and the replay link for each.
import { h, icon, raw, when as show, toast, linkify } from '../lib/dom.js';
import { desk, newIdSafe, save, change, remove, sendJob, stamp, jobFor } from '../lib/desk.js';
import { uses } from '../lib/answer.js';
import { readSession } from '../lib/files.js';
import { KINDS, byStart, dayKey, minutesHeard, sessionEnd, sessionState, showDate, showTime, when } from '../../core/records.mjs';
import { clock, clip, squash, toLatin } from '../../core/text.mjs';
import { linksOf } from '../../core/captions.mjs';
import { ownSite } from '../../core/links.mjs';
import { campaignName, campaignOptions, copyBtn, dayTime, empty, inUse, linkRow, list, notSaved, openLink, pick, plural, progressFor, settings, sheet, until } from './parts.js';

const C = { month: null, find: '', part: 'said' };
const HUES = ['#4ade80', '#93b7ff', '#ffbb3d', '#d0abff', '#5fd8d0', '#ff9d8c', '#c8dd5c'];
const hue = (id) => (id ? HUES[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length] : 'var(--faint)');
const sessions = () => pick('session', (s) => s.status !== 'cancelled' && !s.hidden);

function monthGrid() {
  const [y, m] = C.month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)); const lead = (first.getUTCDay() + 6) % 7;
  const days = Math.ceil((lead + new Date(Date.UTC(y, m, 0)).getUTCDate()) / 7) * 7;
  const by = new Map();
  for (const s of sessions().filter((x) => when(x.start)).sort(byStart)) { const k = dayKey(when(s.start)); by.set(k, [...(by.get(k) || []), s]); }
  const today = dayKey(Date.now()); const cells = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.UTC(y, m - 1, 1 - lead + i)); const k = d.toISOString().slice(0, 10); const ev = by.get(k) || [];
    cells.push(h`<div class="day ${d.getUTCMonth() !== m - 1 ? 'out' : ''} ${k === today ? 'today' : ''}"><span class="n num">${d.getUTCDate()}</span>${ev.slice(0, 3).map((s) => h`<button type="button" class="ev ${sessionState(s)}" style="--c:${hue(s.campaign)}" data-do="session" data-id="${s.id}" title="${s.title}"><b>${s.title}</b>${/T00:00/.test(s.start) ? '' : showTime(s.start)}</button>`)}${show(ev.length > 3, () => h`<span class="soft small">${ev.length - 3} more</span>`)}</div>`);
  }
  const weeks = []; for (let i = 0; i < cells.length; i += 7) weeks.push(h`<div class="week">${cells.slice(i, i + 7)}</div>`);
  return h`<div class="month"><div class="days">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h`<span>${d}</span>`)}</div>${weeks}</div>`;
}
export function sessionRow(s) {
  const st = sessionState(s);
  return h`<li class="ses"><button type="button" data-do="session" data-id="${s.id}"><h3>${s.title}</h3><p class="soft small">${dayTime(s)}${st === 'upcoming' ? `, ${until(s.start)}` : ''}${campaignName(s.campaign) && campaignName(s.campaign) !== s.title ? `, ${clip(campaignName(s.campaign), 40)}` : ''}</p></button>
    <div class="line">${st === 'live' ? h`<span class="pill on">Live now</span>` : ''}${s.replay_url ? copyBtn(s.replay_url, 'Replay link', 'Replay link copied') : st === 'done' ? h`<button type="button" class="btn sm quiet" data-do="edit-session" data-id="${s.id}" data-focus="replay_url">${icon('plus')}Add replay link</button>` : ''}${show(st !== 'done' && (s.join_url || s.page_url), () => copyBtn(s.join_url || s.page_url, s.join_url ? 'Join link' : 'Page link', 'Link copied'))}${show(desk.db.heard[s.id], () => h`<span class="pill on">${plural(desk.db.heard[s.id].points.length, 'point')} noted</span>`)}${show(!desk.db.heard[s.id] && desk.db.script[s.id]?.ears?.left, () => h`<span class="pill">Waiting to be listened to</span>`)}</div></li>`;
}
export function view() {
  C.month ||= dayKey(Date.now()).slice(0, 7);
  const all = sessions().filter((s) => when(s.start)); const now = Date.now();
  const next = all.filter((s) => ['live', 'upcoming'].includes(sessionState(s, now))).sort(byStart);
  const past = all.filter((s) => sessionState(s, now) === 'done').sort((a, b) => sessionEnd(b) - sessionEnd(a));
  const title = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${C.month}-01T00:00:00Z`));
  return h`<div class="head"><div><h1>Calendar</h1><p>Every session, past and coming, with its replay link.</p></div><div class="acts"><button type="button" class="btn go" data-do="edit-session">${icon('plus')}Add a session</button></div></div>
    <div class="cal"><div><div class="month-bar"><h2>${title}</h2><button type="button" class="icon-btn" data-do="month" data-by="-1" aria-label="Previous month">${icon('left')}</button><button type="button" class="icon-btn" data-do="month" data-by="1" aria-label="Next month">${icon('right')}</button><button type="button" class="btn sm quiet" data-do="month" data-by="0">Today</button></div>${monthGrid()}</div>
    <div class="agenda"><section><h2>Coming up</h2>${next.length ? h`<ul>${next.slice(0, 8).map(sessionRow)}</ul>` : h`<p class="soft">Nothing is planned. Sessions appear here when a campaign page with dates is added.</p>`}</section>
      <section><h2>Already happened</h2>${past.length ? h`<ul>${past.slice(0, 14).map(sessionRow)}</ul>` : h`<p class="soft">Past sessions and their replays collect here.</p>`}</section></div></div>`;
}

// ---------------------------------------------------------------- one session
const KIND_ORDER = ['who', 'offer', 'price', 'bonus', 'condition', 'refund', 'date', 'join', 'promise', 'link', 'contact', 'faq', 'agenda', 'other'];
function said(s, heard) {
  if (!heard) return '';
  const groups = KIND_ORDER.map((k) => [k, list(heard.points).filter((p) => p.k === k)]).filter(([, p]) => p.length);
  return h`${show(groups.length, () => inUse(uses().get(`s:${s.id}`)))}${show(heard.same_as, () => h`<p class="soft small">This was the same recording as “${desk.db.session[heard.same_as]?.title || 'an earlier session'}”, so its notes were used.</p>`)}${groups.map(([k, pts]) => h`<div class="part"><h3>${KINDS[k]}</h3><ul style="display:grid;gap:8px">${pts.map((p) => h`<li class="src o-live"><p>${linkify(p.text)}</p><div class="meta"><span class="num">at ${clock(p.t)}</span>${show(p.said, () => h`<span>“${clip(p.said, 150)}”</span>`)}${show(p.sure === false, () => h`<span class="pill warn">Captions unclear</span>`)}</div></li>`)}</ul></div>`)}`;
}
function words(s, script) {
  const q = squash(C.find).toLowerCase(); const like = toLatin(q);
  const hit = (t) => !q || t.toLowerCase().includes(q) || toLatin(t).toLowerCase().includes(like);
  const ps = list(script?.passages).filter((p) => hit(p.text));
  return h`<input type="text" id="find" placeholder="Find a word in what was said" value="${C.find}" data-input="find-words" style="margin:14px 0"><p class="soft small">${plural(ps.length, 'passage')}, ${script?.source === 'recording' ? 'written down from the recording itself' : 'from Zoom’s captions'}</p>${ps.slice(0, 120).map((p) => h`<p style="padding:9px 0;border-top:1px solid var(--line)"><span class="num soft small">${clock(p.t0)}</span><br>${p.text}</p>`)}`;
}
function chat(script, heard) {
  const host = list(script?.host).filter((m) => !m.private); const all = linksOf(script); const sure = (l) => l.by === 'team' || ownSite(l.url); const from = (l) => [script?.chat?.clock ? '' : `At ${clock(l.t)}`, l.n > 1 ? `${l.n} times` : ''].filter(Boolean).join(', ');
  const rows = (ls) => h`<ul class="links">${ls.map((l) => linkRow({ origin: 'live', title: l.label || l.title, link: l.url, opens: l.title, gone: l.gone }, from(l) && h`<span class="soft small num">${from(l)}</span>`))}</ul>`; const ours = all.filter(sure); const others = all.filter((l) => !sure(l));
  return h`${show(ours.length, () => h`<div class="part" style="border:0"><h3>Links posted in the chat</h3>${rows(ours)}</div>`)}
    ${show(others.length, () => h`<details class="q" data-key="chat-others"><summary>${plural(others.length, 'link')} from names the desk doesn’t know${icon('down')}</summary><div><p class="soft small" style="margin-bottom:6px">They may be attendees’ own links, so they never go into a reply by themselves. If a teammate posted them, add that name in Admin.</p>${rows(others)}</div></details>`)}
    ${show(list(heard?.asked).length, () => h`<div class="part"><h3>What people asked during the session</h3><ul class="rows">${heard.asked.map((a) => h`<li style="padding:10px 0"><b>${a.q}</b> ${show(a.n > 1, () => h`<span class="pill">${a.n} people</span>`)}${show(a.example && a.example !== a.q, () => h`<p class="soft small">“${a.example}”</p>`)}</li>`)}</ul></div>`)}
    ${show(host.length, () => h`<div class="part"><h3>Everything the team posted</h3>${host.slice(0, 200).map((m) => h`<p style="padding:7px 0;border-top:1px solid var(--line)"><span class="num soft small">${clock(m.t)}</span><br>${linkify(m.text)}</p>`)}</div>`)}`;
}
export function sessionSheet(id) {
  const s = desk.db.session[id]; if (!s) return null;
  const heard = desk.db.heard[id]; const script = desk.db.script[id]; const st = sessionState(s);
  const upload = h`<label class="drop" data-drop="captions" data-id="${id}"><input type="file" multiple accept=".vtt,.txt,.srt,.docx" data-change="captions" data-id="${id}">${icon('upload')}<b>${script ? 'Add the files again' : 'Add the captions and chat'}</b><span class="small">Drop the closed caption (.vtt) and chat (.txt) files from the Zoom recording here</span></label>`;
  const body = h`<div class="line">${st === 'live' ? h`<span class="pill on">Live now</span>` : h`<span class="pill">${{ upcoming: 'Coming up', done: 'Done', undated: 'No date yet' }[st]}</span>`}${show(campaignName(s.campaign), () => h`<button type="button" class="btn sm quiet" data-do="go" data-view="campaigns" data-id="${s.campaign}">${icon('campaign')}${clip(campaignName(s.campaign), 44)}</button>`)}${show(!s.campaign, () => h`<button type="button" class="btn sm quiet" data-do="edit-session" data-id="${id}">Choose its campaign</button>`)}</div>
    <ul class="rows" style="margin-top:14px">${[['Replay link', s.replay_url], ['Join link', st === 'done' ? '' : s.join_url], ['Page', s.page_url], ['Zoom recording (for the team)', s.zoom?.share_url]].filter(([, u]) => u).map(([t, u]) => h`<li class="line" style="padding:10px 0"><div style="flex:1;min-width:190px"><span class="soft small">${t}</span><br>${openLink(u)}</div>${copyBtn(u, 'Copy', `${t} copied`)}</li>`)}</ul>
    ${show(st === 'done' && !s.replay_url, () => h`<p class="banner" style="margin:14px 0 0">${icon('play')}No replay link yet. It’s what customers ask for most.<button type="button" class="btn sm" data-do="edit-session" data-id="${id}" data-focus="replay_url">Add it</button></p>`)}
    ${show(s.note, () => h`<p style="margin-top:14px;white-space:pre-line">${linkify(s.note)}</p>`)}
    <div style="margin-top:16px">${progressFor(id)}</div>
    ${show(script?.ears?.left, () => h`<p class="banner" style="margin:14px 0 0;background:var(--raise)">${raw('<span class="spin"></span>')}<span>${minutesHeard(script) ? `The agent has listened to ${minutesHeard(script)}${s.minutes ? ` of ${Math.max(Math.round(s.minutes), minutesHeard(script))}` : ''} minutes of the recording, the parts with offers and prices first. The rest follows by itself.` : 'Zoom’s captions couldn’t follow the Hindi, so the agent listens to the recording itself, the parts with offers and prices first. It’s in line.'}</span></p>`)}
    ${show(script?.unclear && !script.ears?.left, () => h`<p class="banner" style="margin:14px 0 0">${icon('warn')}<span>Zoom’s captions couldn’t follow the Hindi here, so check prices, numbers and dates before you promise them.${desk.bundle?.groq ? '' : ' With a Groq key, the agent can listen to the recording itself.'}</span></p>`)}
    ${heard || script ? h`<div class="seg" style="margin-top:18px" role="group">${[['said', 'What Sir offered'], ['chat', 'Chat and links'], ['words', 'Word for word']].map(([k, t]) => h`<button type="button" data-do="part" data-part="${k}" aria-pressed="${C.part === k}">${t}</button>`)}</div>
      ${C.part === 'said' ? (heard ? said(s, heard) : h`<p class="soft" style="margin-top:14px">${script?.ears?.left ? 'The points appear here when the agent has listened to it. Chat and links are ready now.' : 'The captions are here. The agent hasn’t gone through them yet.'}</p><div class="acts"><button type="button" class="btn" data-do="hear" data-id="${id}">${icon('agent')}${script?.ears?.left ? 'Use Zoom’s captions for now' : 'Go through them now'}</button></div>`) : C.part === 'chat' ? chat(script, heard) : words(s, script)}` : ''}
    ${show(!script && st !== 'upcoming', () => h`<div class="part">${show(desk.bundle?.zoom, () => h`<p class="soft" style="margin-bottom:12px">${s.no_captions ? 'Zoom has no captions for this recording.' : 'Captions come from Zoom by themselves, usually a few hours after the session.'} You can also add them by hand.</p>`)}${upload}</div>`)}`;
  return sheet({ title: s.title, sub: `${dayTime(s)}${s.minutes && st === 'done' ? `, ${plural(Math.round(s.minutes), 'minute')}` : ''}`, body, foot: h`<button type="button" class="btn" data-do="edit-session" data-id="${id}">${icon('edit')}Edit</button>${show(script, () => h`<button type="button" class="btn quiet" data-do="hear" data-id="${id}">${icon('redo')}Go through it again</button>`)}` });
}

const split = (v) => { const t = when(v); return t ? [dayKey(t), new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(t)] : ['', '']; };
function form(s, campaign) {
  const [d, t] = split(s?.start); const [, e] = split(s?.end || (s?.start && s?.minutes ? when(s.start) + s.minutes * 60000 : ''));
  return sheet({
    title: s ? 'Edit session' : 'Add a session', body: h`<form class="form" id="ses" data-do="save-session" data-id="${s?.id || ''}">
      <label class="field"><span>Name</span><input type="text" name="title" required value="${s?.title || ''}" placeholder="What support will call it"></label>
      <label class="field"><span>Campaign</span><select name="campaign">${campaignOptions(s?.campaign || campaign, 'None yet')}</select></label>
      <label class="field"><span>Date</span><input type="date" name="date" value="${d}"></label>
      <div class="two"><label class="field"><span>Starts</span><input type="time" name="from" value="${t}"></label><label class="field"><span>Ends</span><input type="time" name="to" value="${e}"></label></div>
      <label class="field"><span>Replay link</span><input type="url" name="replay_url" value="${s?.replay_url || ''}" placeholder="https://"><small>The link customers get. The desk sends it whenever someone asks for the replay.</small></label>
      <label class="field"><span>Join link</span><input type="url" name="join_url" value="${s?.join_url || ''}" placeholder="https://"></label>
      <label class="field"><span>Page</span><input type="url" name="page_url" value="${s?.page_url || ''}" placeholder="https://"></label>
      <label class="field"><span>Note for support</span><textarea name="note" rows="3" placeholder="Anything they should know">${s?.note || ''}</textarea></label></form>`,
    foot: h`<button class="btn go" form="ses">${s ? 'Save changes' : 'Add session'}</button>${show(s, () => h`<button type="button" class="btn quiet bad" data-do="drop-session" data-id="${s.id}">${icon('trash')}Remove</button>`)}`,
  });
}

export const actions = {
  month(app, el) { const by = +el.dataset.by; if (!by) C.month = null; else { const [y, m] = C.month.split('-').map(Number); C.month = new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); } app.draw(); },
  session(app, el) { C.find = ''; C.part = 'said'; app.sheet(() => sessionSheet(el.dataset.id)); },
  part(app, el) { C.part = el.dataset.part; app.draw(); },
  'find-words'(app, el) { C.find = el.value; app.draw(); },
  'edit-session'(app, el) { const s = desk.db.session[el.dataset.id]; app.sheet(form(s, el.dataset.campaign)); if (el.dataset.focus) setTimeout(() => document.querySelector(`#ses [name=${el.dataset.focus}]`)?.focus(), 60); },
  async 'save-session'(app, el) {
    const f = Object.fromEntries(new FormData(el)); const id = el.dataset.id || newIdSafe(); const was = desk.db.session[id];
    const at = (t) => (f.date ? `${f.date}T${t || '00:00'}:00+05:30` : ''); const start = at(f.from); let end = f.to ? at(f.to) : '';
    if (end && when(end) <= when(start)) end = new Date(when(end) + 86400000).toISOString();
    app.close();
    try { await change('session', id, (s) => ({ status: 'planned', from: 'hand', created_at: new Date().toISOString(), ...(was ? {} : stamp()), ...s, id, touched: true, title: squash(f.title), campaign: f.campaign, start, end, minutes: end ? Math.round((when(end) - when(start)) / 60000) : s?.minutes || 150, replay_url: f.replay_url.trim(), join_url: f.join_url.trim(), page_url: f.page_url.trim(), note: f.note.trim() })); toast(was ? 'Saved' : 'Session added'); } catch (e) { toast(notSaved(e), 'bad'); }
  },
  async 'drop-session'(app, el) { if (!app.sure(el, 'Remove for everyone?')) return; app.close(); try { await change('session', el.dataset.id, (s) => ({ ...s, hidden: true, status: 'cancelled' })); toast('Removed'); } catch (e) { toast(notSaved(e), 'bad'); } },
  async captions(app, el, files) {
    const id = el.dataset.id; const got = files || [...el.files]; if (!got.length) return;
    try {
      toast('Reading the files'); const s = await readSession(got, settings().team_names, pick('script').flatMap((k) => list(k.chat?.names)));
      const old = desk.db.script[id];
      const chat = s.chat.messages ? s : { host: old?.host || [], asked: old?.asked || [], links: linksOf(old), chat: old?.chat };
      const script = { id, source: s.source || old?.source || '', passages: s.passages.length ? s.passages : old?.passages || [], host: chat.host, asked: chat.asked, links: chat.links, ...(chat.chat ? { chat: chat.chat } : {}), by: desk.me?.name };
      await save('script', id, script);
      await change('session', id, (x) => ({ ...x, touched: true, no_captions: false, has: { captions: !!script.passages.length, chat: !!(script.host.length || script.asked.length) } }));
      toast(`${s.kinds.join(' and ').replace(/^./, (c) => c.toUpperCase())} added`); await sendJob('session', { id, campaign: desk.db.session[id]?.campaign || '' }, `Going through “${clip(desk.db.session[id]?.title, 50)}”`);
    } catch (e) { toast(notSaved(e), 'bad'); }
    if ('value' in el) el.value = '';
  },
  async hear(app, el) { const id = el.dataset.id; if (jobFor(id)) return; try { await sendJob('session', { id, campaign: desk.db.session[id]?.campaign || '' }, `Going through “${clip(desk.db.session[id]?.title, 50)}”`); } catch (e) { toast(e.message, 'bad'); } },
};
export { empty, showDate, remove };
