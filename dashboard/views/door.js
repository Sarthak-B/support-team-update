// The door: signing in with the team passcode, and the first-time setup.
import { h, icon, raw, when as show, toast } from '../lib/dom.js';
import { desk, setUp, signIn, local, OWNER, REPO, newIdSafe, save, sendJob, stamp, sync } from '../lib/desk.js';
import { Repo } from '../lib/github.js';
import { checkGroqKey } from '../../core/groq.mjs';
import { MIN_PASSCODE, cleanPasscode, passcodePrint, suggestPasscode } from '../../core/crypto.mjs';
import { TEAM_NAMES } from '../../core/captions.mjs';
import { copyBtn, origin } from './parts.js';

export const D = { mode: 'load', busy: '', error: '', step: 1, pat: '', patOk: false, team: suggestPasscode(), admin: '', groq: '', groqModels: null, claude: '', zoom: { id: '', client: '', secret: '' }, name: local.get('name') || '' };
export const KEY_LINK = `https://github.com/settings/personal-access-tokens/new?name=Support+Desk&description=FlexiFunnels+support+desk&target_name=${OWNER}&expires_in=365&contents=write&actions=write&secrets=write`;
export const STARTERS = [['https://official.flexifunnels.com/terms-of-use', 'policy'], ['https://help.flexifunnels.com/support/solutions/articles/36000580428-flexifunnels-account-hold-policy', 'help'], ['https://sb.flexifunnels.com/en-pricing', 'policy']];

const pitch = (logo) => h`<div class="pitch"><div class="brand"><img src="${logo}" alt="">Support Desk</div><div><h1>Know what Sir promised before the customer asks</h1>
  <p class="demo"><span class="s o-live" style="text-decoration:underline var(--u) var(--o) 2px;text-underline-offset:6px">What was said in the session</span>, <span class="s o-page" style="text-decoration:underline var(--u) var(--o) 2px;text-underline-offset:6px">what the page says</span> and <span class="s o-senior" style="text-decoration:underline var(--u) var(--o) 2px;text-underline-offset:6px">what the team confirmed</span>, in one reply you can send.</p></div><p class="soft small">For the FlexiFunnels support and marketing teams</p></div>`;

export function view(logo) {
  if (D.mode === 'load') return h`<div class="loading">${raw('<span class="spin" style="width:26px;height:26px"></span>')}<p>Opening the desk</p></div>`;
  if (D.mode === 'offline') return h`<div class="loading">${icon('warn')}<p>${D.error}</p><button type="button" class="btn" data-do="knock">Try again</button></div>`;
  return h`<main class="door">${pitch(logo)}<div class="gate"><div>${D.mode === 'setup' ? setup() : signin()}</div></div></main>`;
}
const signin = () => h`<h2 style="font-size:26px">Sign in</h2><form class="form" data-do="sign-in"><label class="field"><span>Your name</span><input type="text" name="name" required autocomplete="name" value="${D.name}" placeholder="So the team knows who asked"></label><label class="field"><span>Team passcode</span><input type="password" name="code" required autocomplete="current-password"><small>Arman has it. Dashes and capitals don’t matter.</small></label><label class="tick"><input type="checkbox" name="stay" checked><span>Stay signed in on this device for 30 days</span></label>${show(D.error, () => h`<p class="no" role="alert">${D.error}</p>`)}<button class="btn go" ${raw(D.busy ? 'disabled' : '')}>${D.busy || 'Open the desk'}</button></form>`;

const step = (n, title, ok, body) => h`<div class="step ${ok ? 'done' : ''}" data-key="step${n}"><button type="button" data-do="step" data-n="${n}" aria-expanded="${D.step === n}"><span class="dot">${ok ? icon('check') : n}</span><span>${title}</span>${icon('down')}</button>${show(D.step === n, () => h`<div>${body}</div>`)}</div>`;
export const groqFields = (v = '') => h`<label class="field"><span>Groq key</span><input type="password" name="groq" autocomplete="off" value="${v}" placeholder="gsk_…"><small>Writes the instant replies. Free at <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">console.groq.com</a>. The free plan covers about 100 to 150 replies a day.</small></label>`;
export const claudeFields = (v = '') => h`<label class="field"><span>Claude login</span><input type="password" name="claude" autocomplete="off" value="${v}" placeholder="sk-ant-oat01-…"><small>Reads the pages and the sessions, and checks hard questions. On a computer with Claude Code, run <code>claude setup-token</code> and paste what it prints. It uses that person’s Claude plan.</small></label>`;
export const zoomFields = (z = {}) => h`<ol class="how"><li>Open <a href="https://marketplace.zoom.us/develop/create" target="_blank" rel="noopener noreferrer">Zoom’s app page</a> with the Zoom admin account and create a <b>Server-to-Server OAuth</b> app.</li><li>Under Scopes, add these three:</li></ol>
  ${['cloud_recording:read:list_user_recordings:admin', 'cloud_recording:read:list_recording_files:admin', 'user:read:list_users:admin'].map((s) => h`<div class="copyline"><code>${s}</code>${copyBtn(s, '', 'Scope copied', 'sm quiet')}</div>`)}
  <ol class="how" start="3"><li>Press Activate, then paste the app’s details here.</li></ol>
  <label class="field"><span>Account ID</span><input type="text" name="zid" autocomplete="off" value="${z.id || ''}"></label><label class="field"><span>Client ID</span><input type="text" name="zclient" autocomplete="off" value="${z.client || ''}"></label><label class="field"><span>Client Secret</span><input type="password" name="zsecret" autocomplete="off" value="${z.secret || ''}"><small>In Zoom’s recording settings, keep “Create audio transcript”, “Record an audio only file” and “Save chat messages” switched on.</small></label>`;
export const validClaude = (t) => /^sk-ant-(oat|api)\d\d-[\w-]{20,}$/.test(t);
export const claudeSecret = (t) => (/^sk-ant-api/.test(t) ? { ANTHROPIC_API_KEY: t } : { CLAUDE_CODE_OAUTH_TOKEN: t });

function setup() {
  const ai = !!(D.groq || D.claude); const zoom = !!(D.zoom.id && D.zoom.client && D.zoom.secret); const codes = cleanPasscode(D.team).length >= MIN_PASSCODE && cleanPasscode(D.admin).length >= 8 && !!D.name;
  const ready = D.patOk && codes;
  return h`<h2 style="font-size:26px">Set up the desk</h2><p class="soft" style="margin-top:6px">Once, by the admin. Everyone else only needs the passcode. Keys are locked before they leave this browser.</p>
  <form class="steps" data-do="finish" autocomplete="off">
    ${step(1, 'Connect GitHub', D.patOk, h`<p class="soft">The desk keeps its locked notes in your repo and runs the agent there.</p><ol class="how"><li><a href="${KEY_LINK}" target="_blank" rel="noopener noreferrer">Open this page on GitHub</a>. The name and permissions are filled in.</li><li>Under <b>Repository access</b>, pick <b>Only select repositories</b> and choose <b>${REPO}</b>.</li><li>Press <b>Generate token</b> and paste it here.</li></ol><label class="field"><span>GitHub key</span><input type="password" name="pat" autocomplete="off" value="${D.pat}" placeholder="github_pat_…"></label><button type="button" class="btn" data-do="check-pat" ${raw(D.busy === 'pat' ? 'disabled' : '')}>${D.busy === 'pat' ? 'Checking' : 'Check the key'}</button>`)}
    ${step(2, 'Choose the passcodes', codes, h`<label class="field"><span>Your name</span><input type="text" name="name" value="${D.name}"></label><label class="field"><span>Team passcode</span><input type="text" name="team" autocomplete="off" spellcheck="false" value="${D.team}"><small>Share it with support and marketing. The repo is public, so this passcode is the lock: keep this one, or use at least ${MIN_PASSCODE} characters that nobody can guess.</small></label><div class="acts" style="margin:0">${copyBtn(D.team, 'Copy passcode', 'Passcode copied')}<button type="button" class="btn sm quiet" data-do="new-code">${icon('redo')}Another one</button></div><label class="field"><span>Admin passcode</span><input type="password" name="admin" autocomplete="new-password" value="${D.admin}"><small>Only for you, at least 8 characters. It opens the keys and settings.</small></label><button type="button" class="btn" data-do="step" data-n="3">Next</button>`)}
    ${step(3, 'Connect the AI', ai, h`${groqFields(D.groq)}${claudeFields(D.claude)}<p class="soft small">One is enough to start. Both is best: Groq answers at once, Claude reads deeply.</p><button type="button" class="btn" data-do="check-ai" ${raw(D.busy === 'ai' ? 'disabled' : '')}>${D.busy === 'ai' ? 'Checking' : 'Next'}</button>`)}
    ${step(4, 'Connect Zoom', zoom, h`<p class="soft">So captions and chats arrive by themselves after every webinar. You can skip this and add it later in Admin.</p>${zoomFields(D.zoom)}`)}
    ${show(D.error, () => h`<p class="no" role="alert">${D.error}</p>`)}
    <button class="btn go" style="min-height:50px" ${raw(!ready || D.busy ? 'disabled' : '')}>${D.busy && !['pat', 'ai'].includes(D.busy) ? D.busy : 'Open the desk'}</button>${show(!ready, () => h`<p class="soft small">Steps 1 and 2 are needed. 3 and 4 can wait.</p>`)}</form>`;
}
const read = () => { const f = document.querySelector('.steps'); if (!f) return; const g = (n) => f.querySelector(`[name=${n}]`)?.value.trim(); for (const [n, set] of [['pat', (v) => { if (v !== D.pat) { D.pat = v; D.patOk = false; } }], ['name', (v) => { D.name = v; }], ['team', (v) => { D.team = v; }], ['admin', (v) => { D.admin = v; }], ['groq', (v) => { D.groq = v; }], ['claude', (v) => { D.claude = v; }], ['zid', (v) => { D.zoom.id = v; }], ['zclient', (v) => { D.zoom.client = v; }], ['zsecret', (v) => { D.zoom.secret = v; }]]) { const v = g(n); if (v !== undefined) set(v); } };

export async function knock(app) {
  D.mode = 'load'; D.error = ''; app.draw();
  try { D.mode = (await desk.repo.access()) ? 'signin' : 'setup'; } catch (e) { D.mode = 'offline'; D.error = e.message; }
  app.draw();
}
export const actions = {
  knock: (app) => knock(app),
  async 'sign-in'(app, el) {
    const f = new FormData(el); D.name = String(f.get('name')).trim(); D.error = ''; D.busy = 'Opening'; app.draw();
    try { await signIn(f.get('code'), { name: D.name }, !!f.get('stay')); local.set('name', D.name); D.busy = ''; app.enter(); } catch (e) { D.busy = ''; D.error = e.message; app.draw(); }
  },
  step(app, el) { read(); D.error = ''; const n = +el.dataset.n; D.step = D.step === n ? 0 : n; app.draw(); },
  'new-code'(app) { read(); D.team = suggestPasscode(); const i = document.querySelector('.steps [name=team]'); if (i) i.value = D.team; app.draw(); },
  async 'check-pat'(app) {
    read(); D.error = '';
    if (!/^(github_pat_|ghp_)\w{20,}$/.test(D.pat)) { D.error = 'That doesn’t look like a GitHub key. It starts with github_pat_.'; app.draw(); return; }
    D.busy = 'pat'; app.draw();
    try { const r = await new Repo({ owner: OWNER, repo: REPO, token: D.pat }).check(); if (r.miss.length) D.error = `This key is missing: ${r.miss.join(', ')}. Edit it on GitHub, then check again.`; else { D.patOk = true; D.step = 2; } } catch (e) { D.error = e.kind === 'missing' ? `This key can’t see ${REPO}. Choose the repo under Repository access.` : e.kind === 'bad-key' ? 'GitHub didn’t accept this key.' : e.message; }
    D.busy = ''; app.draw();
  },
  async 'check-ai'(app) {
    read(); D.error = ''; if (D.claude && !validClaude(D.claude)) { D.error = 'That doesn’t look like a Claude login. It starts with sk-ant-oat01-.'; app.draw(); return; }
    if (D.groq) { D.busy = 'ai'; app.draw(); try { D.groqModels = await checkGroqKey(D.groq); } catch (e) { D.error = e.kind === 'bad-key' ? e.message : 'Groq couldn’t be checked. Try again.'; D.busy = ''; app.draw(); return; } }
    D.busy = ''; D.step = 4; app.draw();
  },
  async finish(app) {
    read(); D.error = '';
    const z = D.zoom; const some = z.id || z.client || z.secret; const zoom = !!(z.id && z.client && z.secret);
    if (!D.patOk) { D.step = 1; D.error = 'Check the GitHub key first.'; app.draw(); return; }
    if (some && !zoom) { D.step = 4; D.error = 'Zoom needs all three: Account ID, Client ID and Client Secret. Or clear them for now.'; app.draw(); return; }
    if (D.claude && !validClaude(D.claude)) { D.step = 3; D.error = 'That doesn’t look like a Claude login. It starts with sk-ant-oat01-.'; app.draw(); return; }
    try {
      if (D.groq && !D.groqModels) { D.busy = 'Checking Groq'; app.draw(); D.groqModels = await checkGroqKey(D.groq); }
      D.busy = 'Locking the keys'; app.draw(); local.set('name', D.name);
      const secrets = { ...(D.groq ? { GROQ_API_KEY: D.groq } : {}), ...(D.claude ? claudeSecret(D.claude) : {}), ...(zoom ? { ZOOM_ACCOUNT_ID: z.id, ZOOM_CLIENT_ID: z.client, ZOOM_CLIENT_SECRET: z.secret } : {}) };
      await setUp({ pat: D.pat, passcode: D.team, me: { name: D.name }, secrets, groq: D.groq, groqModels: D.groqModels, zoom, claude: !!D.claude,
        settings: { admin: await passcodePrint(D.admin), team_names: TEAM_NAMES, seniors: ['Arman sir', 'Saurabh sir', 'Marketing'], sign_off: 'FlexiFunnels Support', zoom: { hosts: '', topics: '', skip: 'test', min_minutes: 20 }, ai: { engine: 'auto', claude_model: '' }, created_at: new Date().toISOString() } });
      D.busy = 'Giving the agent its first reading'; app.draw();
      const ids = []; for (const [url, kind] of STARTERS) { const id = newIdSafe(); await save('page', id, { id, campaign: '', url, kind, created_at: new Date().toISOString(), ...stamp() }); ids.push(id); }
      Object.assign(D, { busy: '', pat: '', admin: '', groq: '', claude: '', zoom: { id: '', client: '', secret: '' } });
      app.enter(); await sync();
      sendJob('page', { ids }, 'Reading FlexiFunnels’ terms and pricing').catch((e) => toast(e.message, 'bad'));
      if (zoom) setTimeout(() => sendJob('watch', { days: 30 }, 'Getting the last 30 days of webinars from Zoom').catch(() => {}), 4000);
    } catch (e) { D.busy = ''; D.error = e.message; app.draw(); }
  },
};
export { origin };
