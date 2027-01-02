// Updates: what the team posts and what the agent finds. All of it is what the AI answers from, and this screen shows that.
import { h, icon, raw, when as show, toast, linkify } from '../lib/dom.js';
import { desk, newIdSafe, save, stamp, local, activeJobs } from '../lib/desk.js';
import { uses } from '../lib/answer.js';
import { bestPoints, inLine, sessionNews, when } from '../../core/records.mjs';
import { clip, squash } from '../../core/text.mjs';
import { ago, campaignName, campaignOptions, empty, hasAi, inUse, list, notSaved, pick, plural, progress } from './parts.js';
import { diff } from './campaigns.js';

export const fresh = () => { const t = when(local.get('seen')); return pick('update', (u) => when(u.at) > t && u.by !== desk.me?.name).length; };
const all = () => pick('update', (u) => !desk.db.campaign[u.campaign]?.hidden && !desk.db.session[u.session]?.hidden).sort((a, b) => when(b.at) - when(a.at));
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// Everything a reply can draw on at this moment, in one sentence
function stock() {
  const heard = pick('heard', (x) => desk.db.session[x.id] && !desk.db.session[x.id].hidden && list(x.points).length); const reads = pick('page', (p) => !p.hidden && list(desk.db.read[p.id]?.facts).length);
  const sum = (xs) => xs.reduce((n, x) => n + x, 0);
  return and([
    heard.length && `${plural(sum(heard.map((x) => x.points.length)), 'point')} from ${plural(heard.length, 'session')}`, reads.length && `${plural(sum(reads.map((p) => desk.db.read[p.id].facts.length)), 'fact')} from ${plural(reads.length, 'page')}`,
    pick('update', (u) => u.kind !== 'agent').length && `${plural(pick('update', (u) => u.kind !== 'agent').length, 'update')} from the team`, pick('answer').length && `${plural(pick('answer').length, 'confirmed answer')}`].filter(Boolean));
}

// One line of news, what is in it, and that the AI has it
function item(u, used, newest) {
  const s = desk.db.session[u.session]; const heard = desk.db.heard[u.session]; const n = list(heard?.points).length;
  const text = s && n ? sessionNews(desk.db, u.session) : u.text;
  const key = s ? `s:${u.session}` : u.page && !u.changed ? `p:${u.page}` : `u:${u.id}`;
  const inNotes = s ? n > 0 : u.changed ? newest.get(u.page) === u : true;
  return h`<li data-key="up-${u.id}"><span class="face">${u.kind === 'agent' ? icon('agent') : (u.by || '?')[0].toUpperCase()}</span><div><div class="line"><b>${u.by}</b><span class="soft small">${ago(u.at)}</span>${show(campaignName(u.campaign), () => h`<button type="button" class="btn sm quiet flush" data-do="go" data-view="campaigns" data-id="${u.campaign}">${clip(campaignName(u.campaign), 40)}</button>`)}</div>
    <p class="text">${linkify(text)}</p>${diff(u.changed)}
    ${show(s && n, () => h`<ul class="learned">${bestPoints(heard, 3).map((p) => h`<li>${linkify(clip(p.text, 190))}</li>`)}</ul>`)}
    ${show(inNotes, () => inUse(used.get(key)))}
    ${show(s, () => h`<button type="button" class="btn sm" style="margin-top:10px" data-do="session" data-id="${u.session}">${n > 3 ? `See all ${n}` : 'Open the session'}</button>`)}
    ${show(u.kind !== 'agent' && u.by === desk.me?.name, () => h`<button type="button" class="btn sm quiet flush" style="margin-top:6px" data-do="drop-update" data-id="${u.id}">Remove</button>`)}</div></li>`;
}

export function view() {
  const us = all(); const jobs = activeJobs().filter((j) => j.kind !== 'ask'); const known = stock(); const used = uses(); const line = inLine(desk.db).length;
  const recent = pick('job', (j) => j.status === 'failed' && Date.now() - when(j.ended_at) < 86400000 && j.kind !== 'ask');
  const newest = new Map(); for (const u of us) if (u.changed && !newest.has(u.page)) newest.set(u.page, u);
  return h`<div class="head"><div><h1>Updates</h1><p>What the team posts and what the agent finds. The AI uses all of it in its replies by itself, from the moment it’s here.</p></div></div>
  <form class="composer" data-do="post"><label class="sr" for="up-text">Update</label><textarea id="up-text" name="text" rows="3" placeholder="Tell support what’s new: a changed offer, a new bonus, a delay"></textarea><div class="line"><select name="campaign" style="flex:1;min-width:180px;width:auto" aria-label="Campaign">${campaignOptions('', 'About everything')}</select><button class="btn go">Post update</button></div></form>
  ${show(jobs.length, () => h`<div style="display:grid;gap:10px;margin-bottom:22px">${jobs.map(progress)}</div>`)}
  ${recent.map((j) => h`<p class="banner bad">${icon('warn')}<span><b>${j.what || 'A check'} didn’t work.</b> ${j.error?.message || ''} ${j.error?.hint || ''}</span></p>`)}
  ${show((known || line) && hasAi(), () => h`<div class="stock">${icon('agent')}<div>${show(known, () => h`<p><b>In the AI’s notes right now:</b> ${known}.</p>`)}${show(line, () => h`<p class="soft">${plural(line, 'more recording')} ${line === 1 ? 'is' : 'are'} in line. Zoom’s captions miss the Hindi, so the agent listens to the recordings itself, the parts with offers and prices first. On Groq’s free plan that is up to 4 hours of sound a day. Until then the AI has their chat and links.</p>`)}</div></div>`)}
  ${us.length ? h`<ul class="feed">${us.slice(0, 80).map((u) => item(u, used, newest))}</ul>` : empty('No updates yet', 'Post the first one, or add a campaign and the agent reports what it finds.')}`;
}
export const actions = {
  async post(app, el) { const f = new FormData(el); const text = String(f.get('text')).trim(); if (squash(text).length < 3) return; const id = newIdSafe(); el.reset(); try { await save('update', id, { id, kind: 'team', text, campaign: f.get('campaign') || '', ...stamp() }); toast('Posted. Replies use it from now on.'); } catch (e) { const t = document.getElementById('up-text'); if (t && !t.value) t.value = text; toast(notSaved(e), 'bad'); } },
  async 'drop-update'(app, el) { if (!app.sure(el, 'Remove it?')) return; try { await app.remove('update', el.dataset.id); } catch (e) { toast(notSaved(e), 'bad'); } },
};
export { raw };
