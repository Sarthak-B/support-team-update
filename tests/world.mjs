// A private copy of the desk for tests: a real git repo for the locked notes, and the agent run step by step.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { newDataKey, importDataKey, seal, unseal, b64u } from '../core/crypto.mjs';
import { filePath, label } from '../core/records.mjs';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const sh = (cwd, ...a) => execFileSync(a[0], a.slice(1), { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export async function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-test-'));
  const origin = path.join(dir, 'origin.git'); const seed = path.join(dir, 'seed');
  sh(dir, 'git', 'init', '-q', '--bare', origin);
  sh(dir, 'git', 'init', '-q', '-b', 'data', seed);
  sh(seed, 'git', 'config', 'user.email', 't@t'); sh(seed, 'git', 'config', 'user.name', 't');
  fs.writeFileSync(path.join(seed, 'README.md'), 'locked'); sh(seed, 'git', 'add', '-A'); sh(seed, 'git', 'commit', '-qm', 'start'); sh(seed, 'git', 'push', '-q', origin, 'data');
  const raw = newDataKey(); const key = await importDataKey(raw);
  const put = async (col, id, v) => {
    sh(seed, 'git', 'pull', '-q', origin, 'data');
    const f = path.join(seed, filePath(col, id)); fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(await seal(key, label(col, id), v))); sh(seed, 'git', 'add', '-A'); sh(seed, 'git', 'commit', '-qm', 'x'); sh(seed, 'git', 'push', '-q', origin, 'HEAD:data');
  };
  const all = async (col) => {
    sh(seed, 'git', 'pull', '-q', origin, 'data'); const d = path.join(seed, 'r', col); const out = {};
    if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) out[f.slice(0, -5)] = await unseal(key, label(col, f.slice(0, -5)), JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')));
    return out;
  };
  let n = 0;
  const run = async (kind, job = {}, env = {}) => {
    const work = path.join(dir, `run${n++}`); const data = path.join(work, 'data'); fs.mkdirSync(work);
    sh(dir, 'git', 'clone', '-q', '-b', 'data', '--depth', '1', `file://${origin}`, data);
    const e = { PATH: process.env.PATH, HOME: dir, DATA_DIR: data, WORK_DIR: path.join(work, 'w'), SUPPORT_DATA_KEY: raw, KIND: kind, REF: `ref${n}abc`, DESK_TEST: 'local', CHROME_PATH: process.env.CHROME_PATH || '', ...(kind === 'watch' ? {} : { JOB: b64u(new TextEncoder().encode(JSON.stringify(await seal(key, 'job', job)))) }), ...env };
    let log = ''; let code = 0;
    for (const phase of ['collect', 'understand', 'save']) {
      code = await new Promise((ok) => { const p = spawn('node', [path.join(ROOT, 'agent/run.mjs'), phase], { env: e, cwd: work }); p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; }); p.on('close', ok); });
      if (code) break;
    }
    return { log, code };
  };
  return { dir, put, all, run, raw };
}
export const serve = (fn) => new Promise((ok) => { const s = http.createServer(fn).listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() })); });
export const CLAUDE = { CLAUDE_CODE_OAUTH_TOKEN: 'test', CLAUDE_BIN: path.join(ROOT, 'tests/fakes/claude') };
