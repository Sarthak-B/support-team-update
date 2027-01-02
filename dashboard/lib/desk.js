// The desk itself: signing in, keeping every screen up to date, saving, and sending jobs to the agent.
import { Repo } from './github.js';
import { b64u, unb64u, importDataKey, lockWithPasscode, newDataKey, newId, seal, unlockWithPasscode, unseal } from '../../core/crypto.mjs';
import { emptyDb, filePath, fromPath, label, notesOf, rows, when, campaignState } from '../../core/records.mjs';
import { Finder } from '../../core/search.mjs';
import { CHAT } from '../../core/captions.mjs';

export const OWNER = 'Sarthak-B';
export const REPO = 'support-team-update';
const FIRST = ['setting', 'campaign', 'session', 'brief', 'question', 'answer', 'update', 'job', 'page'];
const KEEP_DAYS = 30;

const listeners = new Set();
export const desk = {
  repo: new Repo({ owner: OWNER, repo: REPO }), db: emptyDb(), key: null, bundle: null, me: null,
  ready: false, syncing: false, offline: '', version: 0, known: new Map(), wrote: new Map(), jobs: new Map(), lastSync: 0, runs: [],
  on(fn) { listeners.add(fn); }, tell(what = 'data') { this.version++; listeners.forEach((f) => f(what)); },
};

// ---------------------------------------------------------------- browser storage that may be switched off
const box = (s) => ({
  get: (k) => { try { return JSON.parse(s().getItem(`supportdesk.${k}`)); } catch { return null; } },
  set: (k, v) => { try { if (v === null) s().removeItem(`supportdesk.${k}`); else s().setItem(`supportdesk.${k}`, JSON.stringify(v)); } catch { /* private window */ } },
});
export const local = box(() => localStorage);
export const tab = box(() => sessionStorage);

// locked records are kept in the browser as they came, so opening the desk is instant
const cache = {
  open: null,
  db() {
    this.open ||= new Promise((ok) => {
      try { const r = indexedDB.open('supportdesk', 1); r.onupgradeneeded = () => r.result.createObjectStore('r'); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); } catch { ok(null); }
    });
    return this.open;
  },
  async run(mode, fn) { const d = await this.db(); if (!d) return null; return new Promise((ok) => { try { const t = d.transaction('r', mode); const q = fn(t.objectStore('r')); t.oncomplete = () => ok(q?.result ?? null); t.onerror = () => ok(null); t.onabort = () => ok(null); } catch { ok(null); } }); },
  get(sha) { return this.run('readonly', (s) => s.get(sha)); },
  put(sha, v) { return this.run('readwrite', (s) => s.put(v, sha)); },
  async trim(keep) { const all = await this.run('readonly', (s) => s.getAllKeys()); const old = (all || []).filter((k) => k !== '#key' && !keep.has(k)); if (old.length) await this.run('readwrite', (s) => { old.forEach((k) => s.delete(k)); }); },
  clear() { return this.run('readwrite', (s) => s.clear()); },
};

// Staying signed in: the keys are stored locked, with a key the browser keeps and never hands out
const safe = {
  async key() {
    const have = await cache.run('readonly', (s) => s.get('#key')); if (have) return have;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await cache.run('readwrite', (s) => s.put(k, '#key')); return k;
  },
  async lock(v) { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.key(), new TextEncoder().encode(JSON.stringify(v))); return { iv: b64u(iv), ct: b64u(new Uint8Array(ct)) }; },
  async open(x) { try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(x.iv) }, await this.key(), unb64u(x.ct)))); } catch { return null; } },
};

// ---------------------------------------------------------------- signing in
async function open(bundle, me) {
  desk.bundle = bundle; desk.me = me; desk.repo.token = bundle.pat; desk.key = await importDataKey(bundle.dataKey);
}
export async function resume() {
  const kept = tab.get('in') || local.get('in'); const s = kept?.ct ? await safe.open(kept) : null;
  if (!s?.bundle || (s.until && s.until < Date.now())) return false;
  await open(s.bundle, s.me); desk.accessAt = s.at;
  return true;
}
async function remember(stay) {
  const s = await safe.lock({ bundle: desk.bundle, me: desk.me, at: desk.accessAt, until: Date.now() + KEEP_DAYS * 86400000 });
  tab.set('in', s); local.set('in', stay ? s : null);
}
export async function signIn(passcode, me, stay) {
  const env = await desk.repo.access();
  if (!env) throw new Error('The desk isn’t set up yet.');
  const bundle = await unlockWithPasscode(passcode, env);
  desk.accessAt = env.at; await open(bundle, me); await remember(stay);
}
export function signOut() {
  tab.set('in', null); local.set('in', null); cache.clear();
  Object.assign(desk, { db: emptyDb(), key: null, bundle: null, me: null, ready: false, known: new Map(), wrote: new Map() }); desk.repo.token = ''; desk.repo.etag = '';
  desk.tell('signed-out');
}
export const setMe = (me) => { desk.me = me; remember(!!local.get('in')); desk.tell('me'); };

// ---------------------------------------------------------------- keeping up to date
let running = null;
export const sync = () => (running ||= pull().finally(() => { running = null; }));
async function pull() {
  if (!desk.key) return;
  desk.syncing = true;
  const began = Date.now(); // what was saved after this moment isn't in the list yet
  const mine = (path) => (desk.wrote.get(path) || 0) > began - 4000;
  try {
    const tree = await desk.repo.tree();
    desk.offline = ''; desk.lastSync = Date.now();
    if (tree) {
      const access = tree.find((t) => t.path === 'access.json')?.sha;
      if (desk.accessSha && access && access !== desk.accessSha && !desk.ownAccess) desk.stale = 'changed';
      desk.accessSha = access; desk.ownAccess = false;
      const seen = new Set(['access.json']); const todo = [];
      for (const t of tree) {
        const p = fromPath(t.path);
        if (!p) continue;
        seen.add(t.path);
        if (desk.known.get(t.path) !== t.sha && !mine(t.path)) todo.push({ ...p, ...t });
      }
      let gone = false;
      for (const path of [...desk.known.keys()]) if (!seen.has(path) && !mine(path)) { const p = fromPath(path); if (p) delete desk.db[p.col][p.id]; desk.known.delete(path); gone = true; }
      const rank = (c) => (FIRST.includes(c) ? 0 : ['read', 'heard', 'pattern'].includes(c) ? 1 : 2);
      todo.sort((a, b) => rank(a.col) - rank(b.col));
      for (const r of [0, 1, 2]) {
        const part = todo.filter((t) => rank(t.col) === r);
        if (!part.length) continue;
        let i = 0;
        const worker = async () => {
          while (i < part.length) {
            const t = part[i++];
            let env = await cache.get(t.sha);
            for (let n = 0; !env; n++) {
              try { env = await desk.repo.blob(t.sha); cache.put(t.sha, env); } catch (e) { // a first visit asks for a lot at once
                if (e.kind !== 'slow' || n >= 4 || e.wait > 90) throw e;
                await new Promise((r) => setTimeout(r, e.wait * 1000));
              }
            }
            try { desk.db[t.col][t.id] = await unseal(desk.key, label(t.col, t.id), env); } catch { /* locked with an older key */ }
            desk.known.set(t.path, t.sha);
          }
        };
        await Promise.all(Array.from({ length: 8 }, worker));
        desk.ready = true; desk.tell('data');
      }
      if (gone || !desk.ready) { desk.ready = true; desk.tell('data'); }
      if (todo.length > 40) cache.trim(new Set(tree.map((t) => t.sha)));
    } else if (!desk.ready) { desk.ready = true; desk.tell('data'); }
  } catch (e) {
    if (e.kind === 'bad-key') {
      // the admin saved a new key (sign in again), or this one ran out (the admin has to save a new one)
      const now = await desk.repo.access().catch(() => null);
      desk.stale = now && now.at !== desk.accessAt ? 'changed' : 'key';
      if (!desk.db.setting.main) { const env = await desk.repo.open('r/setting/main.json').catch(() => null); if (env) try { desk.db.setting.main = await unseal(desk.key, label('setting', 'main'), env); } catch { /* another key */ } }
      desk.ready = true; desk.tell('stale');
    } else { const was = desk.offline; desk.offline = e.message; if (was !== e.message) desk.tell('offline'); }
  } finally { desk.syncing = false; }
}

// ---------------------------------------------------------------- saving: shown at once, then sent one by one
let line = Promise.resolve();
const queue = (fn) => { const p = line.then(fn, fn); line = p.catch(() => {}); return p; };

export async function change(col, id, make) {
  const path = filePath(col, id); const before = desk.db[col][id];
  desk.db[col][id] = make(before ? structuredClone(before) : undefined); desk.tell('data');
  return queue(async () => {
    for (let i = 0; ; i++) {
      const env = JSON.stringify(await seal(desk.key, label(col, id), desk.db[col][id]));
      try {
        const sha = await desk.repo.put(path, env, desk.known.get(path));
        desk.known.set(path, sha); desk.wrote.set(path, Date.now()); cache.put(sha, JSON.parse(env)); desk.repo.etag = '';
        return desk.db[col][id];
      } catch (e) {
        if (e.kind !== 'clash' || i >= 6) { if (before) desk.db[col][id] = before; else delete desk.db[col][id]; desk.tell('data'); throw e; }
        await new Promise((r) => setTimeout(r, 250 + Math.random() * 700 * (i + 1)));
        const now = await desk.repo.file(path); // someone else changed it: put our change on top of theirs
        if (now) { desk.known.set(path, now.sha); try { desk.db[col][id] = make(await unseal(desk.key, label(col, id), JSON.parse(now.text))); } catch { /* keep ours */ } } else desk.known.delete(path);
      }
    }
  });
}
export const save = (col, id, value) => change(col, id, () => value);
export async function remove(col, id) {
  const path = filePath(col, id); const before = desk.db[col][id]; delete desk.db[col][id]; desk.tell('data');
  return queue(async () => {
    for (let i = 0; i < 4; i++) {
      const sha = desk.known.get(path) || (await desk.repo.file(path))?.sha;
      if (!sha) return;
      try { await desk.repo.del(path, sha); desk.known.delete(path); desk.wrote.set(path, Date.now()); desk.repo.etag = ''; return; } catch (e) {
        if (e.kind !== 'clash' || i === 3) { desk.db[col][id] = before; desk.tell('data'); throw e; }
        desk.known.set(path, (await desk.repo.file(path))?.sha || ''); await new Promise((r) => setTimeout(r, 400));
      }
    }
  });
}
export const newIdSafe = () => newId(10);
export const stamp = () => ({ by: desk.me?.name || 'Someone', at: new Date().toISOString() });

// ---------------------------------------------------------------- the agent
export const PHASES = ['Collect', 'Read and understand', 'Save for the team'];
export async function sendJob(kind, job, what) {
  const ref = newId(12);
  const live = { ref, kind, what, about: job.ids || (job.id ? [job.id] : []), campaign: job.campaign || '', by: desk.me?.name, started_at: new Date().toISOString(), status: 'starting', phase: -1, run: 0 };
  desk.jobs.set(ref, live); desk.tell('job');
  try {
    const env = await seal(desk.key, 'job', { ...job, what, by: desk.me?.name || '' });
    live.run = await desk.repo.start(kind, ref, b64u(new TextEncoder().encode(JSON.stringify(env)))); live.status = 'queued';
  } catch (e) { live.status = 'failed'; live.error = { message: e.message, hint: '' }; desk.tell('job'); throw e; }
  desk.tell('job'); follow(live);
  return ref;
}
async function follow(j) {
  for (let i = 0; i < 900 && ['queued', 'running', 'starting'].includes(j.status); i++) {
    await new Promise((r) => setTimeout(r, i < 20 ? 3000 : 6000));
    if (!desk.key) return;
    try {
      if (j.run) {
        const s = await desk.repo.steps(j.run);
        const at = PHASES.map((p) => s.steps.find((x) => x.name === p));
        const phase = at.reduce((n, x, k) => (x && x.status !== 'queued' && x.status !== 'pending' ? k : n), -1);
        const status = s.status === 'completed' ? 'finishing' : s.status === 'queued' ? 'queued' : 'running';
        if (status === 'finishing') {
          await sync();
          const rec = desk.db.job[j.ref] || (j.kind === 'watch' ? desk.db.job.watch : null);
          if (rec && rec.status !== 'running') { Object.assign(j, { status: rec.status, error: rec.error, result: rec.result, report: rec.report, ai_problem: rec.ai_problem, ended_at: rec.ended_at }); } else if (s.result === 'success' && i > 1) j.status = 'done'; else if (s.result && s.result !== 'success') { j.status = 'failed'; j.error = { message: s.result === 'cancelled' ? 'Stopped.' : 'The agent stopped unexpectedly.', hint: '' }; }
          desk.tell('job');
          if (!['queued', 'running', 'starting'].includes(j.status)) return;
        } else if (j.phase !== phase || j.status !== status) { j.phase = phase; j.status = status; desk.tell('job'); }
      }
    } catch (e) { if (e.kind === 'bad-key') return; }
  }
}
export async function stopJob(ref) { const j = desk.jobs.get(ref); if (j?.run) await desk.repo.stop(j.run); if (j) { j.status = 'failed'; j.error = { message: 'Stopped.', hint: '' }; desk.tell('job'); } }
// runs in progress: mine with live steps, the team's from the saved records
export function activeJobs() {
  const mine = [...desk.jobs.values()].filter((j) => ['starting', 'queued', 'running'].includes(j.status));
  const team = rows(desk.db, 'job').filter((j) => j.status === 'running' && !desk.jobs.has(j.ref) && Date.now() - when(j.started_at) < 3600000);
  return [...mine, ...team];
}
export const jobFor = (id) => activeJobs().find((j) => j.about?.includes(id) || j.campaign === id);

// if nobody's computer has asked Zoom for a while (GitHub's own timer is often late), this one does
export async function nudgeWatch() {
  if (!desk.bundle?.zoom || [...desk.jobs.values()].some((j) => j.kind === 'watch' && Date.now() - when(j.started_at) < 50 * 60000)) return;
  try {
    desk.runs = await desk.repo.runs(25);
    const watches = desk.runs.filter((r) => /watch/.test(r.title) || r.event === 'schedule'); const last = Math.max(0, ...watches.map((r) => when(r.at)));
    // chats the agent read in an older way, without their links, are read again right away
    const behind = (desk.db.job.watch?.result?.chats || 0) < CHAT && rows(desk.db, 'script').some((k) => !(k.chat?.v >= CHAT) && desk.db.session[k.id]?.zoom?.uuid) && !watches.some((r) => r.status !== 'completed');
    if (behind || Date.now() - last > 50 * 60000) await sendJob('watch', {}, behind ? 'Reading the webinar chats again, for every link in them' : 'Checking Zoom and pages');
  } catch { /* next time */ }
}

// ---------------------------------------------------------------- everything the desk knows, ready to search
let memo = { v: -1 };
export function finder() {
  if (memo.v !== desk.version) {
    const notes = notesOf(desk.db); const lean = {};
    for (const c of rows(desk.db, 'campaign')) lean[c.id] = { on: 0.3, upcoming: 0.25, ended: -0.25 }[campaignState(c, desk.db)] || 0;
    memo = { v: desk.version, finder: new Finder(notes), lean };
  }
  return memo;
}

// ---------------------------------------------------------------- first-time setup, and changing keys later
export async function saveAccess(bundle, passcode) {
  const env = { ...(await lockWithPasscode(passcode, bundle)), at: new Date().toISOString() };
  const was = await desk.repo.file('access.json');
  desk.ownAccess = true;
  desk.accessSha = await desk.repo.put('access.json', JSON.stringify(env, null, 1) + '\n', was?.sha, 'Update access');
  desk.accessAt = env.at; desk.bundle = bundle; if (desk.me) await remember(!!local.get('in'));
}
export async function setUp({ pat, passcode, me, settings, secrets, groq, groqModels, zoom, claude }) {
  desk.repo.token = pat;
  await desk.repo.ensureData();
  const bundle = { v: 1, pat, dataKey: newDataKey(), groq: groq || '', models: groqModels || null, zoom: !!zoom, claude: !!claude };
  await open(bundle, me);
  await desk.repo.setSecrets({ SUPPORT_DATA_KEY: bundle.dataKey, ...secrets });
  await saveAccess(bundle, passcode);
  await save('setting', 'main', settings);
  await remember(true); desk.ready = true; desk.tell('data');
}
