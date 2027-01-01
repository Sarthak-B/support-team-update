// Updates: marketing tells support what's new; the agent adds what it found.
import { h, icon, when as show, toast, linkify, raw } from '../lib/dom.js';
import { desk, newIdSafe, save, stamp, local, activeJobs } from '../lib/desk.js';
import { when } from '../../core/records.mjs';
import { clip, squash } from '../../core/text.mjs';
import { ago, campaignName, campaignOptions, empty, notSaved, pick, progress } from './parts.js';
import { diff } from './campaigns.js';

export const fresh = () => { const t = when(local.get('seen')); return pick('update', (u) => when(u.at) > t && u.by !== desk.me?.name).length; };
const all = () => pick('update', (u) => !desk.db.campaign[u.campaign]?.hidden).sort((a, b) => when(b.at) - when(a.at));
export function view() {
  const us = all(); const jobs = activeJobs().filter((j) => j.kind !== 'ask');
  const recent = pick('job', (j) => j.status === 'failed' && Date.now() - when(j.ended_at) < 86400000 && j.kind !== 'ask');
  return h`<div class="head"><div><h1>Updates</h1><p>Anything new that support should know. What you write here counts as confirmed, so replies use it straight away.</p></div></div>
  <form class="composer" data-do="post"><label class="sr" for="up-text">Update</label><textarea id="up-text" name="text" rows="3" placeholder="Tell support what’s new: a changed offer, a new bonus, a delay"></textarea><div class="line"><select name="campaign" style="flex:1;min-width:180px;width:auto" aria-label="Campaign">${campaignOptions('', 'About everything')}</select><button class="btn go">Post update</button></div></form>
  ${show(jobs.length, () => h`<div style="display:grid;gap:10px;margin-bottom:22px">${jobs.map(progress)}</div>`)}
  ${recent.map((j) => h`<p class="banner bad">${icon('warn')}<span><b>${j.what || 'A check'} didn’t work.</b> ${j.error?.message || ''} ${j.error?.hint || ''}</span></p>`)}
  ${us.length ? h`<ul class="feed">${us.slice(0, 80).map((u) => h`<li><span class="face">${u.kind === 'agent' ? icon('agent') : (u.by || '?')[0].toUpperCase()}</span><div><div class="line"><b>${u.by}</b><span class="soft small">${ago(u.at)}</span>${show(campaignName(u.campaign), () => h`<button type="button" class="btn sm quiet flush" data-do="go" data-view="campaigns" data-id="${u.campaign}">${clip(campaignName(u.campaign), 40)}</button>`)}</div><p class="text">${linkify(u.text)}</p>${diff(u.changed)}${show(u.session && desk.db.session[u.session], () => h`<button type="button" class="btn sm" style="margin-top:8px" data-do="session" data-id="${u.session}">Open the session</button>`)}${show(u.kind !== 'agent' && u.by === desk.me?.name, () => h`<button type="button" class="btn sm quiet flush" style="margin-top:6px" data-do="drop-update" data-id="${u.id}">Remove</button>`)}</div></li>`)}</ul>` : empty('No updates yet', 'Post the first one, or add a campaign and the agent reports what it finds.')}`;
}
export const actions = {
  async post(app, el) { const f = new FormData(el); const text = String(f.get('text')).trim(); if (squash(text).length < 3) return; const id = newIdSafe(); el.reset(); try { await save('update', id, { id, kind: 'team', text, campaign: f.get('campaign') || '', ...stamp() }); toast('Posted. Support has it now.'); } catch (e) { const t = document.getElementById('up-text'); if (t && !t.value) t.value = text; toast(notSaved(e), 'bad'); } },
  async 'drop-update'(app, el) { if (!app.sure(el, 'Remove it?')) return; try { await app.remove('update', el.dataset.id); } catch (e) { toast(notSaved(e), 'bad'); } },
};
export { raw };
