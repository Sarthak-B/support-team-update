// Campaigns: the brief support works from, built from the pages, the sessions and the team's updates.
import { h, icon, raw, when as show, toast, linkify } from '../lib/dom.js';
import { desk, newIdSafe, save, change, sendJob, stamp, jobFor } from '../lib/desk.js';
import { readPlan } from '../lib/files.js';
import { PAGE_KINDS, byStart, sessionState, showDate, showTime, when } from '../../core/records.mjs';
import { clip, squash } from '../../core/text.mjs';
import { ago, campaignOptions, campaignPill, campaigns, copyBtn, dayTime, empty, list, marks, notSaved, openLink, pick, plural, progressFor, sheet, source, until } from './parts.js';
import { sessionRow } from './calendar.js';

const pagesOf = (cid) => pick('page', (p) => p.campaign === cid && !p.hidden);
const sessionsOf = (cid) => pick('session', (s) => s.campaign === cid && s.status !== 'cancelled' && !s.hidden).sort(byStart);
const waiting = (cid) => pick('question', (q) => q.campaign === cid && q.status === 'open');
const shot = (cid) => pagesOf(cid).map((p) => desk.db.thumb[p.id]?.img).find(Boolean);

export function view(app, id) {
  if (id && desk.db.campaign[id]) return one(desk.db.campaign[id]);
  const all = campaigns();
  return h`<div class="head"><div><h1>Campaigns</h1><p>Give the desk a page link and it reads the whole page, puts the dates on the calendar and prepares support for what customers will ask.</p></div><div class="acts"><button type="button" class="btn go" data-do="new-campaign">${icon('plus')}Add a campaign</button></div></div>
  ${all.length ? h`<div class="camps">${all.map((c) => {
    const b = desk.db.brief[c.id]; const next = sessionsOf(c.id).find((s) => ['live', 'upcoming'].includes(sessionState(s))); const w = waiting(c.id).length; const img = shot(c.id); const job = jobFor(c.id);
    return h`<button type="button" class="camp" data-key="${c.id}" data-do="go" data-view="campaigns" data-id="${c.id}"><span class="shot" style="${img ? `background-image:url(data:image/jpeg;base64,${img})` : ''}">${img ? '' : icon('campaign')}</span><span><h2>${c.name}</h2><p>${job ? job.what : b?.one_line || c.note || (pagesOf(c.id).length ? 'Waiting for its first reading' : 'No page yet')}</p></span>
      <span class="side">${job ? h`<span class="pill on">${raw('<span class="spin"></span>')}Reading</span>` : campaignPill(c)}${show(next, () => h`<span>${dayTime(next)}</span>`)}${show(w, () => h`<span class="pill warn">${w} waiting for an answer</span>`)}</span></button>`;
  })}</div>` : empty('No campaigns yet', 'Paste the link of an event or offer page. The agent reads everything on it in a minute or two.', h`<button type="button" class="btn go" data-do="new-campaign">Add the first campaign</button>`)}`;
}

const sect = (id, title, sub, body, side = '') => h`<section class="sect" id="${id}"><header><h2>${title}</h2>${side}${show(sub, () => h`<p>${sub}</p>`)}</header>${body}</section>`;
const check = (x) => show(x.check, () => h`<span class="pill warn">Check this number</span>`);

function one(c) {
  const b = desk.db.brief[c.id] || {}; const pages = pagesOf(c.id); const ses = sessionsOf(c.id); const open = waiting(c.id);
  const mine = pick('answer', (a) => a.campaign === c.id); const news = pick('update', (u) => u.campaign === c.id).sort((x, y) => when(y.at) - when(x.at));
  const live = list(b.live_only); const offers = list(b.offers); const bonuses = list(b.bonuses); const who = list(b.who_gets_what); const fine = list(b.fine_print); const mix = list(b.mixups); const qs = list(b.questions);
  const next = ses.find((s) => ['live', 'upcoming'].includes(sessionState(s))); const job = jobFor(c.id);
  const jumps = [['live', 'Only said live', live.length], ['offer', 'What’s on offer', offers.length + bonuses.length], ['who', 'Who gets what', who.length + fine.length], ['mix', 'Easy to misread', mix.length], ['ask', 'Likely questions', qs.length + mine.length], ['wait', 'Waiting for an answer', open.length], ['sessions', 'Sessions', ses.length], ['pages', 'Pages and plans', pages.length]].filter(([, , n]) => n);
  const noAi = !desk.bundle?.groq && !desk.bundle?.claude;
  return h`<button type="button" class="btn sm quiet" data-do="go" data-view="campaigns" style="margin:0 0 14px -10px">${icon('back')}All campaigns</button>
  <div class="head"><div><div class="line" style="margin-bottom:8px">${campaignPill(c)}${show(b.made_at, () => h`<span class="soft small">Brief written ${ago(b.made_at)}${b.ai ? ` by ${b.ai}` : ''}</span>`)}</div><h1>${c.name}</h1>${show(b.one_line, () => h`<p>${b.one_line}</p>`)}</div>
    <div class="acts"><button type="button" class="btn" data-do="add-to" data-id="${c.id}">${icon('plus')}Add a page or plan</button><button type="button" class="btn" data-do="edit-campaign" data-id="${c.id}">${icon('edit')}Edit</button>${show(pages.length || ses.length, () => h`<button type="button" class="btn quiet" data-do="rebrief" data-id="${c.id}" ${raw(job ? 'disabled' : '')}>${icon('redo')}Write the brief again</button>`)}</div></div>
  ${show(job, () => h`<div style="margin-bottom:18px">${progressFor(c.id)}</div>`)}
  ${show(noAi && pages.some((p) => desk.db.read[p.id]), () => h`<p class="banner">${icon('agent')}The page is saved word for word. Connect Claude or Groq in Admin and the agent also writes the brief.</p>`)}
  ${show(c.note, () => h`<p class="banner" style="align-items:flex-start;background:var(--raise)">${icon('person')}<span>${linkify(c.note)}</span></p>`)}
  ${show(b.made_at, () => h`<dl class="facts">${[['When', next ? `${dayTime(next)}, ${until(next.start) || 'live now'}` : ses.length ? `Last session ${dayTime(ses.at(-1))}` : ''], ['Who it’s for', b.for_whom], ['How to join', b.join?.text], ['Refund', b.refund?.text]].filter(([, v]) => v).map(([k, v]) => h`<div><dt>${k}</dt><dd>${linkify(clip(v, 260))}</dd></div>`)}</dl>`)}
  ${show(jumps.length > 2, () => h`<div class="jump">${jumps.map(([k, t, n]) => h`<button type="button" data-do="jump" data-to="${k}">${t}<b class="num">${n}</b></button>`)}</div>`)}
  ${show(live.length, () => h`<section class="only-live" id="live"><h2>Said live, not on the page</h2><p style="margin-top:5px">Customers heard these from Sir. The page doesn’t mention them, or says something else.</p><ul style="margin-top:10px">${live.map((x) => h`<li><h3>${x.claim}</h3>${show(x.page_says, () => h`<p class="soft">The page says: ${x.page_says}</p>`)}${show(x.tell, () => h`<p>${x.tell}</p>`)}<div class="line" style="margin-top:7px">${marks(x.src)}${check(x)}</div></li>`)}</ul></section>`)}
  ${show(offers.length || bonuses.length, () => sect('offer', 'What’s on offer', '', h`${offers.map((o) => h`<div class="offer"><div><h3>${o.name}</h3>${show(o.price, () => h`<p class="price num">${o.price}${show(o.was, () => h`<s>${o.was}</s>`)}</p>`)}</div><div><p>${o.what}</p>${show(o.condition, () => h`<p class="soft">Condition: ${o.condition}</p>`)}${show(o.until, () => h`<p class="soft">Until ${o.until}</p>`)}</div><div class="line" style="align-content:start">${marks(o.src)}${check(o)}</div></div>`)}
    ${bonuses.map((o) => h`<div class="offer"><div><h3>${o.name}</h3>${show(o.value, () => h`<p class="soft">Worth ${o.value}</p>`)}</div><div>${show(o.who, () => h`<p>${o.who}</p>`)}${show(o.how, () => h`<p class="soft">How to claim: ${o.how}</p>`)}${show(o.until, () => h`<p class="soft">Until ${o.until}</p>`)}</div><div class="line" style="align-content:start"><span class="pill">Bonus</span>${marks(o.src)}${check(o)}</div></div>`)}`))}
  ${show(who.length || fine.length, () => sect('who', 'Who gets what', '', h`${who.map((x) => h`<div class="offer"><h3>${x.who}</h3><div><p>${x.gets}</p>${show(x.condition, () => h`<p class="soft">Condition: ${x.condition}</p>`)}</div><div>${marks(x.src)}</div></div>`)}${show(fine.length, () => h`<div class="part" style="border:0;margin-top:6px"><h3>The part customers miss</h3><ul class="dots">${fine.map((x) => h`<li>${x.point}${show(x.why, () => h` <span class="soft">${x.why}</span>`)} ${marks(x.src)}</li>`)}</ul></div>`)}`))}
  ${show(mix.length, () => sect('mix', 'Easy to misread', 'Where customers hear one thing and the offer says another.', h`${mix.map((x) => h`<div class="mix"><div><p class="soft small">They may think</p><p>${x.thinks}</p></div><div><p class="soft small">What’s true</p><p>${x.actually}</p></div>${show(x.say, () => h`<div class="say"><span>${x.say}</span>${copyBtn(x.say, 'Copy')}</div>`)}<div>${marks(x.src)}</div></div>`)}`))}
  ${show(qs.length || mine.length, () => sect('ask', 'Likely questions', 'Ready before anyone asks. The Ask screen uses them too.', h`${mine.map((a) => h`<details class="q"><summary>${clip(a.q, 180)}${icon('down')}</summary><div><p style="white-space:pre-line">${linkify(a.a)}</p><div class="line" style="margin-top:10px">${copyBtn(a.a, 'Copy answer')}<span class="origin o-senior">Answered by ${a.by}</span></div></div></details>`)}${qs.map((x) => h`<details class="q"><summary>${x.q}${icon('down')}</summary><div><p>${linkify(x.a)}</p><div class="line" style="margin-top:10px">${copyBtn(x.a, 'Copy answer')}${marks(x.src)}</div></div></details>`)}`))}
  ${show(open.length, () => sect('wait', 'Waiting for an answer', 'Support can’t answer these yet. Clear them before the session if you can.', h`<ul class="rows">${open.map((q) => h`<li class="line" style="padding:12px 0"><div style="flex:1;min-width:220px"><b>${q.q}</b><p class="soft small">${q.why || ''} For ${q.to}.</p></div><button type="button" class="btn sm" data-do="answer-question" data-id="${q.id}">Answer</button></li>`)}</ul>`))}
  ${sect('sessions', 'Sessions', '', ses.length ? h`<ul>${ses.map(sessionRow)}</ul>` : h`<p class="soft">No dates were found on the page.</p>`, h`<button type="button" class="btn sm quiet" data-do="edit-session" data-campaign="${c.id}">${icon('plus')}Add a session</button>`)}
  ${sect('pages', 'Pages and plans', '', pages.length ? h`<ul class="rows">${pages.map(pageRow)}</ul>` : h`<p class="soft">Nothing added yet.</p>`)}
  ${show(news.length, () => sect('news', 'Updates', '', h`<ul class="rows">${news.slice(0, 12).map((u) => h`<li style="padding:12px 0"><p style="white-space:pre-line">${linkify(u.text)}</p>${diff(u.changed)}<p class="soft small">${u.by}, ${ago(u.at)}</p></li>`)}</ul>`))}`;
}
export const diff = (d) => show(d, () => h`<div class="diff">${list(d.gone).map((t) => h`<span class="old">${t}</span>`)}${list(d.added).map((t) => h`<span class="new">${t}</span>`)}</div>`);
function pageRow(p) {
  const r = desk.db.read[p.id]; const job = jobFor(p.id);
  return h`<li class="line" style="padding:13px 0"><div style="flex:1;min-width:220px"><b>${clip(r?.title || p.name || p.url, 90)}</b><p class="soft small">${PAGE_KINDS[p.kind || r?.kind] || 'Page'}${r?.blocks?.length ? `, ${plural(r.blocks.length, 'line')}${r.facts?.length ? ` and ${plural(r.facts.length, 'fact')}` : ''}, read ${ago(r.read_at)}` : ''}</p>${show(r?.problem, () => h`<p class="no small">${r.problem.message} ${r.problem.hint}</p>`)}</div>
    ${show(job, () => h`<span class="pill on">${raw('<span class="spin"></span>')}Reading</span>`)}${show(r?.blocks?.length, () => h`<button type="button" class="btn sm" data-do="page" data-id="${p.id}">${icon('eye')}Everything on it</button>`)}${show(p.url, () => copyBtn(p.url, 'Link', 'Link copied'))}<button type="button" class="btn sm quiet" data-do="read-again" data-id="${p.id}" ${raw(job ? 'disabled' : '')}>${icon('redo')}Read again</button></li>`;
}

function pageSheet(id) {
  const p = desk.db.page[id]; const r = desk.db.read[id]; if (!p || !r) return null;
  const block = (b) => h`<p class="${b.h ? 'h' : ''} ${b.hidden ? 'pop' : ''}">${show(b.hidden, () => h`<span class="pill">Popup or closed part</span> `)}${linkify(b.t)}</p>`;
  const pics = list(r.images).filter((i) => i.text);
  return sheet({ title: clip(r.title || p.name || 'Page', 90), sub: `${PAGE_KINDS[p.kind || r.kind] || 'Page'}, read ${showDate(r.read_at)} at ${showTime(r.read_at)}`, body: h`${show(p.url, () => h`<p style="margin-bottom:14px">${openLink(r.final_url || p.url)}</p>`)}
    ${show(r.changed && (list(r.changed.added).length || list(r.changed.gone).length), () => h`<div class="part" style="border:0;margin-top:0"><h3>What changed ${ago(r.changed_at)}</h3>${diff(r.changed)}</div>`)}
    ${show(list(r.facts).length, () => h`<div class="part"><h3>${plural(r.facts.length, 'fact')} the agent noted</h3><ul class="dots">${r.facts.map((f) => h`<li>${linkify(f.t)}</li>`)}</ul></div>`)}
    <div class="part"><h3>The whole page, word for word</h3><div class="page-text">${list(r.blocks).map(block)}</div></div>
    ${show(pics.length, () => h`<div class="part"><h3>Text inside ${plural(pics.length, 'picture')}</h3><div class="page-text">${pics.map((i) => h`<p class="pic">${i.text}</p>`)}</div></div>`)}
    ${show(list(r.links).length, () => h`<div class="part"><h3>Links and buttons</h3><ul class="rows">${r.links.slice(0, 60).map((l) => h`<li class="line" style="padding:8px 0"><span style="flex:1;min-width:180px">${l.text || 'Link'}<br><span class="small">${openLink(l.url)}</span></span>${copyBtn(l.url, 'Copy', 'Link copied')}</li>`)}</ul></div>`)}
    ${list(r.more).map((m) => h`<div class="part"><h3>It leads to: ${m.title || 'another page'}</h3><p class="small" style="margin-bottom:8px">${openLink(m.url)}</p><div class="page-text">${list(m.blocks).map(block)}</div></div>`)}`,
  foot: h`<label class="line" style="flex:1"><span class="soft small">This is a</span><select data-change="page-kind" data-id="${id}" style="width:auto;flex:1;min-width:150px">${Object.entries(PAGE_KINDS).map(([k, t]) => h`<option value="${k}" ${raw((p.kind || r.kind) === k ? 'selected' : '')}>${t}</option>`)}</select></label><button type="button" class="btn quiet bad" data-do="drop-page" data-id="${id}">${icon('trash')}Remove</button>` });
}

const sourceFields = (first) => h`<label class="field"><span>Page links</span><textarea name="urls" rows="3" placeholder="https://sb.flexifunnels.com/…">${''}</textarea><small>One per line: registration page, closing page, replay page. Google Docs and Sheets work too, if anyone with the link can view them.</small></label>
  <label class="field"><span>Plan or notes</span><textarea name="plan" rows="5" placeholder="Paste the plan: offers, bonuses, who gets what, what not to promise"></textarea></label>
  <label class="drop" data-drop="plan-file"><input type="file" multiple accept=".docx,.xlsx,.csv,.txt,.md" data-change="plan-file">${icon('upload')}<span class="small">Or drop a Word, Excel or text file to fill in the plan</span></label>${first}`;

async function addSources(cid, { urls, plan }) {
  const ids = [];
  const links = String(urls || '').split(/\s+/).map((u) => u.trim()).filter((u) => /^(https?:\/\/)?[\w-]+(\.[\w-]+)+/.test(u)).map((u) => (/^https?:/i.test(u) ? u : `https://${u}`));
  for (const url of [...new Set(links)]) { const same = pagesOf(cid).find((p) => p.url === url); const id = same?.id || newIdSafe(); if (!same) await save('page', id, { id, campaign: cid, url, created_at: new Date().toISOString(), ...stamp() }); ids.push(id); }
  if (squash(plan).length > 10) { const id = newIdSafe(); await save('page', id, { id, campaign: cid, url: '', name: 'Plan', kind: 'plan', text: plan.trim(), created_at: new Date().toISOString(), ...stamp() }); ids.push(id); }
  return ids;
}
const readThem = (ids, cid, what) => sendJob('page', { ids, campaign: cid }, what);

export const actions = {
  jump(app, el) { document.getElementById(el.dataset.to)?.scrollIntoView({ behavior: 'smooth' }); },
  words(app, el) { app.sheet(sheet({ title: 'The exact words', body: h`<ul style="display:grid;gap:12px">${el.dataset.codes.split(' ').map((c) => { const r = app.resolve(c); return r ? source({ ...r, quote: '' }) : ''; })}</ul>` })); },
  page(app, el) { app.sheet(() => pageSheet(el.dataset.id)); },
  'new-campaign'(app) { app.sheet(sheet({ title: 'Add a campaign', sub: 'A link is enough. The agent finds the name, dates and offers by itself.', body: h`<form class="form" id="camp" data-do="save-campaign">${sourceFields(h`<label class="field"><span>Name</span><input type="text" name="name" placeholder="Leave empty to use the page’s own name"></label>`)}</form>`, foot: h`<button class="btn go" form="camp">Add and read it</button>` })); },
  async 'save-campaign'(app, el) {
    const f = Object.fromEntries(new FormData(el)); const name = squash(f.name);
    if (!squash(f.urls) && squash(f.plan).length < 10 && !name) { toast('Paste a page link or a plan first', 'bad'); return; }
    const id = newIdSafe(); app.close();
    try {
      let host = ''; try { const u = new URL(/^https?:/i.test(f.urls.trim()) ? f.urls.trim().split(/\s+/)[0] : `https://${f.urls.trim().split(/\s+/)[0]}`); host = u.pathname.replace(/^\/|\/$/g, '').split('/').pop().replace(/[-_]+/g, ' ') || u.hostname; } catch { /* only a plan */ }
      await save('campaign', id, { id, name: name || clip(host.replace(/^./, (c) => c.toUpperCase()), 60) || 'New campaign', auto_name: !name, created_at: new Date().toISOString(), ...stamp() });
      app.go('campaigns', id); const ids = await addSources(id, f);
      if (ids.length) await readThem(ids, id, `Reading ${plural(ids.length, 'page')}`);
    } catch (e) { toast(notSaved(e), 'bad'); }
  },
  'add-to'(app, el) { app.sheet(sheet({ title: 'Add a page or plan', sub: desk.db.campaign[el.dataset.id].name, body: h`<form class="form" id="more" data-do="save-more" data-id="${el.dataset.id}">${sourceFields('')}</form>`, foot: h`<button class="btn go" form="more">Add and read it</button>` })); },
  async 'save-more'(app, el) { const f = Object.fromEntries(new FormData(el)); const cid = el.dataset.id; if (!squash(f.urls) && squash(f.plan).length < 10) { toast('Paste a page link or a plan first', 'bad'); return; } app.close(); try { const ids = await addSources(cid, f); if (ids.length) await readThem(ids, cid, `Reading ${plural(ids.length, 'page')}`); else toast('That link didn’t look right', 'bad'); } catch (e) { toast(notSaved(e), 'bad'); } },
  async 'plan-file'(app, el, files) { const got = files || [...el.files]; if (!got.length) return; try { const t = await readPlan(got); const box = el.closest('form').querySelector('[name=plan]'); box.value = [box.value.trim(), t].filter(Boolean).join('\n\n'); toast('Added to the plan'); } catch (e) { toast(e.message, 'bad'); } if ('value' in el) el.value = ''; },
  async 'read-again'(app, el) { const p = desk.db.page[el.dataset.id]; try { await sendJob('page', { ids: [p.id], campaign: p.campaign, force: true }, 'Reading the page again'); } catch (e) { toast(e.message, 'bad'); } },
  async rebrief(app, el) { try { await sendJob('campaign', { id: el.dataset.id, campaign: el.dataset.id }, 'Writing the brief again'); } catch (e) { toast(e.message, 'bad'); } },
  async 'page-kind'(app, el) { try { await change('page', el.dataset.id, (p) => ({ ...p, kind: el.value })); toast('Saved'); } catch (e) { toast(notSaved(e), 'bad'); } },
  async 'drop-page'(app, el) { if (!app.sure(el, 'Remove for everyone?')) return; app.close(); try { await change('page', el.dataset.id, (p) => ({ ...p, hidden: true })); toast('Removed'); } catch (e) { toast(notSaved(e), 'bad'); } },
  'edit-campaign'(app, el) {
    const c = desk.db.campaign[el.dataset.id];
    app.sheet(sheet({ title: 'Edit campaign', body: h`<form class="form" id="ec" data-do="save-edit" data-id="${c.id}"><label class="field"><span>Name</span><input type="text" name="name" required value="${c.name}"></label><label class="field"><span>Note for support</span><textarea name="note" rows="5" placeholder="The one thing everyone must know">${c.note || ''}</textarea><small>Counts as confirmed by you, so it wins over the page and the session.</small></label><label class="field"><span>Status</span><select name="status"><option value="">Work it out from the dates</option><option value="on" ${raw(c.status === 'on' ? 'selected' : '')}>Running</option><option value="ended" ${raw(c.status === 'ended' ? 'selected' : '')}>Ended</option></select></label></form>`, foot: h`<button class="btn go" form="ec">Save changes</button><button type="button" class="btn quiet bad" data-do="drop-campaign" data-id="${c.id}">${icon('trash')}Remove</button>` }));
  },
  async 'save-edit'(app, el) { const f = Object.fromEntries(new FormData(el)); app.close(); try { await change('campaign', el.dataset.id, (c) => ({ ...c, name: squash(f.name), auto_name: false, note: f.note.trim(), status: f.status, ...(f.note.trim() !== (c.note || '') ? { by: desk.me.name, note_at: new Date().toISOString() } : {}) })); toast('Saved'); } catch (e) { toast(notSaved(e), 'bad'); } },
  async 'drop-campaign'(app, el) { if (!app.sure(el, 'Remove for everyone?')) return; app.close(); app.go('campaigns'); try { await change('campaign', el.dataset.id, (c) => ({ ...c, hidden: true, status: 'ended' })); for (const p of pagesOf(el.dataset.id)) await change('page', p.id, (x) => ({ ...x, hidden: true })); toast('Removed'); } catch (e) { toast(notSaved(e), 'bad'); } },
};
export { campaignOptions };
