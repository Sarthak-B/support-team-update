// Admin: keys, Zoom rules, passcodes and the agent. Opens with the admin passcode.
import { h, icon, raw, when as show, toast } from '../lib/dom.js';
import { change, desk, saveAccess, sync, sendJob, activeJobs, save, newIdSafe, stamp } from '../lib/desk.js';
import { Repo } from '../lib/github.js';
import { OWNER, REPO } from '../lib/desk.js';
import { checkGroqKey } from '../../core/groq.mjs';
import { MIN_PASSCODE, cleanPasscode, passcodeMatches, passcodePrint, suggestPasscode, unlockWithPasscode } from '../../core/crypto.mjs';
import { PAGE_KINDS, when } from '../../core/records.mjs';
import { clip, squash } from '../../core/text.mjs';
import { ago, copyBtn, list, notSaved, pick, plural, progress, settings } from './parts.js';
import { KEY_LINK, claudeFields, claudeSecret, groqFields, validClaude, zoomFields } from './door.js';

const A = { open: false, error: '', busy: '', secrets: null, code: '', runs: null };
export const lock = () => { A.open = false; };
async function refresh(app) { try { A.secrets = await desk.repo.secrets(); A.runs = await desk.repo.runs(12); } catch { /* shown as unknown */ } app.draw(); }

const conn = (key, title, ok, text, form, trouble) => h`<details class="q" data-key="c-${key}"><summary><span class="${trouble ? 'no' : ok ? 'ok' : 'soft'}" style="display:grid">${icon(trouble ? 'warn' : ok ? 'check' : 'link')}</span><span>${title}<br><span class="soft small" style="font-weight:400">${text}</span></span>${icon('down')}</summary><div><form class="form" data-do="save-key" data-key="${key}">${form}<div class="acts" style="margin:0"><button class="btn go" ${raw(A.busy === key ? 'disabled' : '')}>${A.busy === key ? 'Saving' : ok ? 'Replace' : 'Connect'}</button>${show(ok && key !== 'github', () => h`<button type="button" class="btn quiet bad" data-do="cut" data-key="${key}">Disconnect</button>`)}</div></form></div></details>`;
const RUN = { success: ['check', 'ok', 'Done'], failure: ['warn', 'no', 'Failed'], cancelled: ['close', 'soft', 'Stopped'] };

export function view() {
  if (!A.open) return h`<div style="max-width:420px"><div class="head"><h1>Admin</h1></div><form class="form" data-do="open-admin"><label class="field"><span>Admin passcode</span><input type="password" name="code" autocomplete="off" required></label>${show(A.error, () => h`<p class="no" role="alert">${A.error}</p>`)}<button class="btn go">Open</button></form></div>`;
  const s = settings(); const has = (n) => (A.secrets ? A.secrets.has(n) : false); const z = s.zoom || {}; const ai = s.ai || {};
  const chk = pick('job', (j) => j.kind === 'check' && j.result).sort((a, b) => when(b.ended_at) - when(a.ended_at))[0]; const checking = activeJobs().find((j) => j.kind === 'check');
  const watch = desk.db.job.watch; const zoomText = watch?.result?.zoom_problem ? `${watch.result.zoom_problem.message} ${watch.result.zoom_problem.hint}` : 'Captions and chat arrive by themselves';
  const global = pick('page', (p) => !p.campaign && !p.hidden);
  return h`<div class="head"><div><h1>Admin</h1></div><div class="acts"><button type="button" class="btn" data-do="lock-admin">Lock</button></div></div>
  <section class="sect" style="padding-top:0"><header><h2>Connections</h2><button type="button" class="btn sm" data-do="check-all" ${raw(checking ? 'disabled' : '')}>${icon('agent')}Check them all</button></header>
    ${show(checking, () => progress(checking))}${show(chk && !checking, () => h`<ul style="margin-bottom:10px">${[['Zoom', chk.result.zoom], ['Claude', chk.result.claude], ['Groq', chk.result.groq]].map(([n, r]) => h`<li class="line" style="padding:4px 0"><span class="${r?.ok ? 'ok' : 'no'}" style="display:grid">${icon(r?.ok ? 'check' : 'warn')}</span><b>${n}</b><span class="soft">${r?.message || ''} ${r?.hint || ''}</span></li>`)}<li class="soft small">Checked ${ago(chk.ended_at)}</li></ul>`)}
    ${conn('groq', 'Groq', !!desk.bundle.groq, 'Instant replies', groqFields())}
    ${conn('claude', 'Claude', has('CLAUDE_CODE_OAUTH_TOKEN') || has('ANTHROPIC_API_KEY'), 'Reads pages and sessions, checks hard questions', claudeFields())}
    ${conn('zoom', 'Zoom', has('ZOOM_CLIENT_SECRET'), zoomText, zoomFields(), watch?.result?.zoom_problem)}
    ${conn('github', 'GitHub', true, desk.stale === 'key' ? 'This key has run out. Add a new one below.' : 'Keeps the locked notes and runs the agent', h`<p class="soft">Replace it before it runs out, or when someone who knew the passcode leaves. <a href="${KEY_LINK}" target="_blank" rel="noopener noreferrer">Make a new key</a> for only ${REPO}, paste it here, then delete the old one on GitHub.</p><label class="field"><span>GitHub key</span><input type="password" name="pat" autocomplete="off" placeholder="github_pat_…"></label><label class="field"><span>New team passcode</span><input type="text" name="code" value="${suggestPasscode()}" autocomplete="off" spellcheck="false"><small>The key is locked with the passcode, so both change together. Copy it before you press Replace.</small></label>`, desk.stale === 'key')}
  </section>
  <section class="sect"><header><h2>What to take from Zoom</h2><p>Only webinars are read. Team meetings on the same account are never opened, unless you name them here.</p></header><form class="form" data-do="save-zoom">
    <label class="field"><span>Zoom accounts</span><input type="text" name="hosts" value="${z.hosts || ''}" placeholder="Leave empty for all of them"><small>Host emails, with commas between them.</small></label>
    <div class="two"><label class="field"><span>Also take meetings called</span><input type="text" name="topics" value="${z.topics || ''}" placeholder="mentoring, bootcamp"></label><label class="field"><span>Skip anything called</span><input type="text" name="skip" value="${z.skip || ''}" placeholder="test"></label></div>
    <label class="field"><span>When Zoom’s captions can’t follow Hindi</span><select name="ears">${[['auto', 'Listen to the recording instead'], ['always', 'Always listen to the recording'], ['never', 'Use Zoom’s captions anyway']].map(([k, t]) => h`<option value="${k}" ${raw((z.ears || 'auto') === k ? 'selected' : '')}>${t}</option>`)}</select><small>Listening uses Groq’s free plan, up to 8 hours of sound a day for each of its two listening models.</small></label>
    <label class="field"><span>Names the team uses in Zoom chat</span><textarea name="names" rows="2">${list(s.team_names).join(', ')}</textarea><small>Messages from these names are read as Sir’s and the team’s. So are those of anyone who speaks in the webinar or keeps posting our own links. Everyone else is an attendee, and their name is never kept.</small></label><div><button class="btn">Save</button></div></form></section>
  <section class="sect"><header><h2>The agent</h2></header><form class="form" data-do="save-ai"><div class="two"><label class="field"><span>Who reads pages and sessions</span><select name="engine">${[['auto', 'Claude first, Groq as stand-in'], ['groq', 'Only Groq']].map(([k, t]) => h`<option value="${k}" ${raw((ai.engine || 'auto') === k ? 'selected' : '')}>${t}</option>`)}</select></label><label class="field"><span>Claude model</span><select name="model">${[['', 'What the plan uses'], ['opus', 'Opus, the most careful'], ['sonnet', 'Sonnet, quicker'], ['haiku', 'Haiku, lightest on the plan']].map(([k, t]) => h`<option value="${k}" ${raw((ai.claude_model || '') === k ? 'selected' : '')}>${t}</option>`)}</select></label></div><div class="acts" style="margin:0"><button class="btn">Save</button><button type="button" class="btn quiet" data-do="watch-now">${icon('redo')}Check Zoom and pages now</button></div></form>
    ${show(list(A.runs).length, () => h`<h3 style="margin:22px 0 6px">Latest runs</h3><ul class="rows">${A.runs.slice(0, 8).map((r) => { const [i, c, t] = RUN[r.result] || ['clock', 'soft', r.status === 'queued' ? 'Waiting' : 'Running']; return h`<li class="line" style="padding:9px 0"><span class="${c}" style="display:grid">${icon(i)}</span><span style="flex:1">${/watch/.test(r.title) || r.event === 'schedule' ? 'Zoom and page check' : r.title.replace(/^Support agent\s*/i, '').split(' ')[0].replace(/^./, (x) => x.toUpperCase()) || 'Run'}</span><span class="soft small">${t}, ${ago(r.at)}</span></li>`; })}</ul>`)}</section>
  <section class="sect"><header><h2>Policies and help pages</h2><p>Used for every campaign.</p></header><ul class="rows">${global.map((p) => h`<li class="line" style="padding:10px 0"><div style="flex:1;min-width:200px"><b>${clip(desk.db.read[p.id]?.title || p.url, 70)}</b><p class="soft small">${PAGE_KINDS[p.kind] || 'Page'}${desk.db.read[p.id] ? `, ${plural(list(desk.db.read[p.id].facts).length, 'fact')}, read ${ago(desk.db.read[p.id].read_at)}` : ', not read yet'}</p></div><button type="button" class="btn sm quiet" data-do="page" data-id="${p.id}">See it</button><button type="button" class="btn sm quiet" data-do="read-again" data-id="${p.id}">Read again</button></li>`)}</ul><form class="line" data-do="add-policy" style="margin-top:14px"><input type="url" name="url" placeholder="https://help.flexifunnels.com/…" style="flex:1;min-width:210px" required aria-label="Page link"><button class="btn">Add</button></form></section>
  <section class="sect"><header><h2>Team</h2></header><form class="form" data-do="save-team"><div class="two"><label class="field"><span>Who answers questions</span><input type="text" name="seniors" value="${list(s.seniors).join(', ')}"></label><label class="field"><span>Emails are signed</span><input type="text" name="sign" value="${s.sign_off || ''}"></label></div><div><button class="btn">Save</button></div></form>
    <details class="q" style="margin-top:20px" data-key="c-code"><summary>Change the team passcode${icon('down')}</summary><div><form class="form" data-do="save-code"><label class="field"><span>New team passcode</span><input type="text" name="code" value="${A.code ||= suggestPasscode()}" spellcheck="false" autocomplete="off"><small>Everyone signs in again with the new one. If someone left the team, replace the GitHub key as well.</small></label><div class="acts" style="margin:0"><button class="btn go">Change it</button>${copyBtn(A.code, 'Copy', 'Passcode copied', '')}</div></form></div></details>
    <details class="q" data-key="c-admin"><summary>Change the admin passcode${icon('down')}</summary><div><form class="form" data-do="save-admin"><label class="field"><span>New admin passcode</span><input type="password" name="code" autocomplete="new-password"><small>At least 8 characters.</small></label><div><button class="btn go">Change it</button></div></form></div></details></section>`;
}

const keep = async (app, fn, said) => { try { await fn(); toast(said); } catch (e) { toast(notSaved(e), 'bad'); } app.draw(); };
const words = (v) => String(v || '').split(/[,\n]/).map(squash).filter(Boolean);
export const actions = {
  async 'open-admin'(app, el) { const c = new FormData(el).get('code'); A.error = ''; if (await passcodeMatches(c, settings().admin)) { A.open = true; app.draw(); refresh(app); } else { A.error = 'That isn’t the admin passcode.'; app.draw(); } },
  'lock-admin'(app) { A.open = false; app.go('ask'); },
  async 'save-key'(app, el) {
    const f = Object.fromEntries(new FormData(el)); const k = el.dataset.key; const v = (n) => String(f[n] || '').trim(); A.busy = k; app.draw();
    try {
      if (k === 'claude' && !validClaude(v('claude'))) throw new Error('That doesn’t look like a Claude login. It starts with sk-ant-oat01-.');
      if (k === 'zoom' && !(v('zid') && v('zclient') && v('zsecret'))) throw new Error('Zoom needs all three: Account ID, Client ID and Client Secret.');
      const models = k === 'groq' ? await checkGroqKey(v('groq')) : null; const code = k === 'github' ? '' : await teamCode(app);
      const relock = (more) => saveAccess({ ...desk.bundle, ...more }, code);
      if (k === 'groq') { await desk.repo.setSecrets({ GROQ_API_KEY: v('groq') }); await relock({ groq: v('groq'), models }); }
      if (k === 'claude') { await desk.repo.setSecrets(claudeSecret(v('claude'))); await relock({ claude: true }); }
      if (k === 'zoom') { await desk.repo.setSecrets({ ZOOM_ACCOUNT_ID: v('zid'), ZOOM_CLIENT_ID: v('zclient'), ZOOM_CLIENT_SECRET: v('zsecret') }); await relock({ zoom: true }); }
      if (k === 'github') { if (cleanPasscode(v('code')).length < MIN_PASSCODE) throw new Error(`Use at least ${MIN_PASSCODE} characters for the passcode.`); const r = new Repo({ owner: OWNER, repo: REPO, token: v('pat') }); const c = await r.check(); if (c.miss.length) throw new Error(`This key is missing: ${c.miss.join(', ')}.`); desk.repo.token = v('pat'); await saveAccess({ ...desk.bundle, pat: v('pat') }, v('code')); desk.stale = ''; desk.repo.etag = ''; sync(); toast('New key and passcode saved. Share the new passcode with the team.'); }
      el.reset?.(); A.busy = ''; await refresh(app); if (k !== 'github') {
        toast('Connected'); await sendJob('check', {}, 'Checking the connections');
        if (k === 'zoom') await sendJob('watch', { days: 30 }, 'Getting the last 30 days of webinars from Zoom');
        const unread = pick('page', (p) => !p.hidden && !desk.db.read[p.id]?.ai).map((p) => p.id).slice(0, 12); // saved word for word before there was an AI to read them
        if (k !== 'zoom' && unread.length) await sendJob('page', { ids: unread, force: true }, `Reading ${plural(unread.length, 'page')} that had to wait`);
      }
    } catch (e) { A.busy = ''; toast(e.message, 'bad'); app.draw(); }
  },
  async cut(app, el) { if (!app.sure(el, 'Disconnect?')) return; const k = el.dataset.key; await keep(app, async () => { const code = await teamCode(app); for (const n of { groq: ['GROQ_API_KEY'], claude: ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'], zoom: ['ZOOM_ACCOUNT_ID', 'ZOOM_CLIENT_ID', 'ZOOM_CLIENT_SECRET'] }[k]) await desk.repo.dropSecret(n); await saveAccess({ ...desk.bundle, [k]: k === 'groq' ? '' : false }, code); }, 'Disconnected'); refresh(app); },
  async 'check-all'() { try { await sendJob('check', {}, 'Checking the connections'); } catch (e) { toast(e.message, 'bad'); } },
  async 'watch-now'() { try { await sendJob('watch', {}, 'Checking Zoom and pages'); toast('The agent is on it'); } catch (e) { toast(e.message, 'bad'); } },
  'save-zoom'(app, el) { const f = Object.fromEntries(new FormData(el)); return keep(app, () => change('setting', 'main', (s) => ({ ...s, team_names: words(f.names), zoom: { ...s.zoom, hosts: words(f.hosts).join(', '), topics: f.topics.trim(), skip: f.skip.trim(), ears: f.ears } })), 'Saved'); },
  'save-ai'(app, el) { const f = Object.fromEntries(new FormData(el)); return keep(app, () => change('setting', 'main', (s) => ({ ...s, ai: { engine: f.engine, claude_model: f.model } })), 'Saved'); },
  'save-team'(app, el) { const f = Object.fromEntries(new FormData(el)); return keep(app, () => change('setting', 'main', (s) => ({ ...s, seniors: words(f.seniors), sign_off: squash(f.sign) })), 'Saved'); },
  async 'add-policy'(app, el) { const url = new FormData(el).get('url').trim(); const id = newIdSafe(); el.reset(); await keep(app, async () => { await save('page', id, { id, campaign: '', url, kind: /help\./.test(url) ? 'help' : 'policy', created_at: new Date().toISOString(), ...stamp() }); await sendJob('page', { ids: [id] }, 'Reading a policy page'); }, 'Added'); },
  async 'save-code'(app, el) { const c = new FormData(el).get('code'); if (cleanPasscode(c).length < MIN_PASSCODE) { toast(`Use at least ${MIN_PASSCODE} characters`, 'bad'); return; } await keep(app, () => saveAccess(desk.bundle, c), 'Changed. Share the new passcode with the team.'); A.code = c; app.draw(); },
  async 'save-admin'(app, el) { const c = String(new FormData(el).get('code')); if (cleanPasscode(c).length < 8) { toast('Use at least 8 characters', 'bad'); return; } const admin = await passcodePrint(c); await keep(app, () => change('setting', 'main', (s) => ({ ...s, admin })), 'Changed'); el.reset(); },
};
// The access file is locked with the team passcode, so changing what is inside needs it once more
async function teamCode(app) {
  const code = await app.ask('Team passcode', 'The keys are locked with the team passcode. Type it once to save this change.');
  if (!code) throw new Error('Not saved. The team passcode is needed.');
  await unlockWithPasscode(code, await desk.repo.access());
  return code;
}
