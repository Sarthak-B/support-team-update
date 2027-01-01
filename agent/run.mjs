// node agent/run.mjs collect | understand | save
// The repo and its logs are public, so nothing about campaigns, customers or links is ever printed here.
import fs from 'node:fs';
import path from 'node:path';
import { unseal, unb64u, importDataKey, newId } from '../core/crypto.mjs';
import { rows, when, DAY } from '../core/records.mjs';
import { Store } from './store.mjs';
import { Ai } from './ai.mjs';
import { JOBS } from './jobs.mjs';

const phase = process.argv[2];
const WORK = process.env.WORK_DIR || '.work';
const FILE = path.join(WORK, 'state.json');
const kind = process.env.KIND || 'watch';
const ref = /^[\w-]{4,40}$/.test(process.env.REF || '') ? process.env.REF : newId();
const log = (t) => console.log(`• ${t}`);

const load = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const keep = (s) => { fs.mkdirSync(WORK, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(s)); };
const fail = (s, e) => {
  s.error = { message: e.expected || e.kind ? e.message : 'The agent stopped because of an unexpected problem.', hint: e.hint || '', kind: e.kind || (e.expected ? 'expected' : 'crash') };
  console.log(`✕ ${s.error.kind}`);
  if (s.error.kind === 'crash') console.log(String(e.stack || e).split('\n').filter((l) => /^\s+at .*\/(agent|core)\//.test(l)).slice(0, 4).join('\n') || e.name);
};
const jobRecord = (s, more) => ({
  ref: s.ref, kind: s.kind, by: s.job?.by || '', what: s.job?.what || '', about: s.job?.ids || (s.job?.id ? [s.job.id] : []), campaign: s.job?.campaign || '', started_at: s.started_at, run: process.env.GITHUB_RUN_ID || '', ...more,
});

if (!JOBS[kind]) { console.log('✕ Unknown job'); process.exit(1); }

if (phase === 'collect') {
  if (!(process.env.SUPPORT_DATA_KEY || '').trim()) {
    console.log('The desk isn’t set up yet. Open the dashboard and finish the setup.');
    keep({ skip: true }); process.exit(0);
  }
  const s = { ref: kind === 'watch' ? 'watch' : ref, kind, started_at: new Date().toISOString(), job: {} };
  try {
    const store = await Store.open();
    if (store.unread) log(`${store.unread} records are locked with another key and were left alone`);
    if (process.env.JOB) s.job = await unseal(await importDataKey(process.env.SUPPORT_DATA_KEY.trim()), 'job', JSON.parse(new TextDecoder().decode(unb64u(process.env.JOB))));
    if (kind !== 'watch' && kind !== 'ask') { await store.put('job', s.ref, jobRecord(s, { status: 'running' })); await store.push('Agent started'); }
    Object.assign(s, (await JOBS[kind].collect?.({ store, log }, s.job)) || {});
  } catch (e) { fail(s, e); }
  keep(s);
} else if (phase === 'understand') {
  const s = load();
  if (!s.skip && !s.error) {
    try {
      const store = await Store.open();
      const ai = new Ai({ engine: store.settings.ai?.engine, model: store.settings.ai?.claude_model, log });
      const ctx = { store, ai, log };
      await JOBS[kind].understand(ctx, s.job, s);
      s.ai = ai.name; s.ai_problem = ctx.aiProblem || (ai.ready ? null : { message: 'No AI is connected, so only the raw text was saved.', hint: 'Add a Groq key or a Claude login in Admin.', kind: 'no-key' });
      if (ai.calls) log(`${ai.calls} AI requests, ${ai.name || 'none answered'}`);
    } catch (e) { fail(s, e); }
    for (const k of ['pages']) delete s[k];
    keep(s);
  }
} else if (phase === 'save') {
  const s = load();
  if (s.skip) process.exit(0);
  const store = await Store.open();
  const now = Date.now();
  for (const j of rows(store.db, 'job')) if (j.ref !== s.ref && now - when(j.ended_at || j.started_at) > (j.kind === 'ask' ? 2 : 14) * DAY) store.remove('job', j.ref);
  for (const u of rows(store.db, 'update')) if (u.kind === 'agent' && now - when(u.at) > 60 * DAY) store.remove('update', u.id);
  const last = store.db.job.watch;
  const same = last && JSON.stringify(last.result || null) === JSON.stringify(s.result || null) && !last.error && !s.error;
  if (!(s.kind === 'watch' && s.quiet && same && now - when(last.ended_at) < 6 * 3600000)) {
    const bad = s.error || (s.report?.length && s.report.every((r) => r.message) ? { message: s.report[0].message, hint: s.report[0].hint, kind: 'expected' } : null);
    await store.put('job', s.ref, jobRecord(s, { status: bad ? 'failed' : 'done', ended_at: new Date().toISOString(), error: bad, ai: s.ai || '', ai_problem: s.ai_problem || null, report: s.report || [], result: s.result || null }));
  }
  log((await store.push()) ? 'Saved for the team' : 'Nothing new');
  fs.rmSync(WORK, { recursive: true, force: true });
  if (s.error?.kind === 'crash') process.exit(1);
} else { console.log('Use: collect, understand or save'); process.exit(1); }
