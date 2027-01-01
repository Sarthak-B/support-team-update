// A small GitHub for tests: the "data" branch is a real git repo, and starting the workflow runs the real agent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import nacl from 'tweetnacl';
import { blake2b } from 'blakejs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const b64 = (b) => Buffer.from(b).toString('base64');

export class FakeGitHub {
  constructor({ agentEnv = {}, delay = 0 } = {}) {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-gh-')); this.repo = path.join(this.dir, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', this.repo]);
    this.box = nacl.box.keyPair(); this.secrets = {}; this.runs = []; this.agentEnv = agentEnv; this.delay = delay; this.log = []; this.keys = new Set(['github_pat_testtesttesttesttest']); this.clashes = 0; this.asked = [];
  }
  git(args, input) { return execFileSync('git', ['-C', this.repo, ...args], { input, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_INDEX_FILE: path.join(this.dir, 'index') }, stdio: ['pipe', 'pipe', 'ignore'] }).trim(); }
  head() { try { return this.git(['rev-parse', '--verify', 'refs/heads/data']); } catch { return ''; } }
  find(p) { return this.ls().find((f) => f.path === p); }
  ls() { return this.head() ? this.git(['ls-tree', '-r', '-l', 'data']).split('\n').filter(Boolean).map((l) => { const m = l.match(/^\S+ blob (\S+)\s+(\d+)\t(.+)$/); return { path: m[3], sha: m[1], size: +m[2], type: 'blob' }; }) : []; }
  write(p, text) {
    const old = this.head(); if (old) this.git(['read-tree', old]); else { try { fs.rmSync(path.join(this.dir, 'index')); } catch { /* fresh */ } }
    let sha = '';
    if (text === null) this.git(['update-index', '--force-remove', p]); else { sha = this.git(['hash-object', '-w', '--stdin'], text); this.git(['update-index', '--add', '--cacheinfo', `100644,${sha},${p}`]); }
    const tree = this.git(['write-tree']); const commit = this.git(['commit-tree', tree, '-m', 'x', ...(old ? ['-p', old] : [])]); this.git(['update-ref', 'refs/heads/data', commit, ...(old ? [old] : [])]); return sha;
  }
  openSecret(v) { const all = Buffer.from(v, 'base64'); const eph = all.subarray(0, 32); const both = new Uint8Array(64); both.set(eph); both.set(this.box.publicKey, 32); const out = nacl.box.open(new Uint8Array(all.subarray(32)), blake2b(both, undefined, 24), new Uint8Array(eph), this.box.secretKey); return out && Buffer.from(out).toString(); }

  async handle(method, url, headers, body) {
    const u = new URL(url); const p = u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, ''); const json = (o, status = 200, h = {}) => ({ status, body: JSON.stringify(o), headers: { 'content-type': 'application/json', ...h } });
    this.log.push(`${method} ${p}`); if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    const key = (headers.authorization || '').replace('Bearer ', ''); if (key && !this.keys.has(key)) return json({ message: 'Bad credentials' }, 401);
    const b = body ? JSON.parse(body) : {};
    if (/\/index\.html$/.test(p)) return { status: 200, body: fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8') };
    if (u.hostname === 'raw.githubusercontent.com') { const f = this.find(p.replace(/^\/[^/]+\/[^/]+\/data\//, '')); return f ? { status: 200, body: this.git(['cat-file', 'blob', f.sha]) } : { status: 404, body: '404' }; }
    if (method !== 'GET' && !key) return json({ message: 'Requires authentication' }, 401);
    if (p === '') return json({ private: false, permissions: { push: true, admin: true } });
    if (p === '/git/trees/data') { const etag = `"${this.head()}"`; if (headers['if-none-match'] === etag) return { status: 304, body: '' }; return this.head() ? json({ tree: this.ls() }, 200, { etag, 'access-control-expose-headers': 'ETag' }) : json({}, 404); }
    if (p === '/git/blobs') return this.readOnly ? json({ message: 'Resource not accessible by personal access token' }, 403) : json({ sha: 'x' }, 201);
    if (p.startsWith('/git/blobs/')) return { status: 200, body: this.git(['cat-file', 'blob', p.split('/').pop()]) };
    if (p === '/git/ref/heads/data') return this.head() ? json({ object: { sha: this.head() } }) : json({}, 404);
    if (p === '/git/trees') { this.first = b.tree[0]; return json({ sha: 'tree' }, 201); } if (p === '/git/commits') return json({ sha: 'commit' }, 201);
    if (p === '/git/refs') { this.write(this.first.path, this.first.content); return json({}, 201); }
    if (p.startsWith('/contents/')) {
      const file = decodeURIComponent(p.slice(10)); const f = this.find(file);
      if (method === 'GET') { if (!f) return json({ message: 'Not Found' }, 404); const text = this.git(['cat-file', 'blob', f.sha]); return /raw/.test(headers.accept) ? { status: 200, body: text } : json({ sha: f.sha, content: b64(text) }); }
      if (this.clashes > 0) { this.clashes--; return json({ message: 'is at x but expected y' }, 409); }
      if ((f?.sha || undefined) !== (b.sha || undefined)) return json({ message: 'does not match' }, 409);
      if (method === 'DELETE') { this.write(file, null); return json({}); }
      const sha = this.write(file, Buffer.from(b.content, 'base64').toString()); return json({ content: { sha } }, f ? 200 : 201);
    }
    if (p === '/actions/secrets/public-key') return json({ key: b64(this.box.publicKey), key_id: '1' });
    if (p === '/actions/secrets') return json({ secrets: Object.keys(this.secrets).map((name) => ({ name, updated_at: new Date().toISOString() })) });
    if (p.startsWith('/actions/secrets/')) { const n = p.split('/').pop(); if (method === 'DELETE') delete this.secrets[n]; else this.secrets[n] = this.openSecret(b.encrypted_value); return { status: 204, body: '' }; }
    if (p === '/actions/workflows') return json({ total_count: 1 });
    if (p === '/actions/workflows/agent.yml/dispatches') { const run = { id: 1000 + this.runs.length, inputs: b.inputs, status: 'queued', conclusion: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), event: 'workflow_dispatch', display_title: `Support agent ${b.inputs.kind} ${b.inputs.ref}`, steps: ['Collect', 'Read and understand', 'Save for the team'].map((name) => ({ name, status: 'queued', conclusion: null })) }; this.runs.push(run); this.go(run); return json({ workflow_run_id: run.id }); }
    if (p === '/actions/workflows/agent.yml/runs') return json({ workflow_runs: [...this.runs].reverse() });
    const m = p.match(/^\/actions\/runs\/(\d+)\/(jobs|cancel)/); if (m) { const r = this.runs.find((x) => x.id === +m[1]); return json({ jobs: [{ status: r.status, conclusion: r.conclusion, steps: r.steps }] }); }
    return json({ message: `no ${method} ${p}` }, 404);
  }
  async go(run) {
    if (this.pretend?.(run.inputs)) { run.steps.forEach((x) => Object.assign(x, { status: 'completed', conclusion: 'success' })); Object.assign(run, { status: 'completed', conclusion: 'success', updated_at: new Date().toISOString() }); return; }
    const work = path.join(this.dir, `run${run.id}`); fs.mkdirSync(work); await new Promise((r) => setTimeout(r, this.agentEnv.SLOW ? 2500 : 200)); run.status = 'in_progress';
    execFileSync('git', ['clone', '-q', '-b', 'data', '--depth', '1', `file://${this.repo}`, path.join(work, 'data')]);
    const env = { PATH: process.env.PATH, HOME: this.dir, HTTPS_PROXY: process.env.HTTPS_PROXY || '', ...this.secrets, DATA_DIR: path.join(work, 'data'), WORK_DIR: path.join(work, 'w'), KIND: run.inputs.kind, REF: run.inputs.ref, JOB: run.inputs.job, ...this.agentEnv };
    let out = ''; let bad = false;
    for (const [i, phase] of ['collect', 'understand', 'save'].entries()) {
      run.steps[i].status = 'in_progress'; if (this.agentEnv.SLOW) await new Promise((r) => setTimeout(r, +this.agentEnv.SLOW));
      const code = await new Promise((ok) => { const c = spawn('node', [path.join(ROOT, 'agent/run.mjs'), phase], { env, cwd: work }); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.on('close', ok); });
      run.steps[i].status = 'completed'; run.steps[i].conclusion = code ? 'failure' : 'success'; if (code) { bad = true; break; }
    }
    run.output = out; run.conclusion = bad ? 'failure' : 'success'; run.status = 'completed'; run.updated_at = new Date().toISOString();
  }
  // connects the pretend GitHub (and Groq) to a browser page
  async attach(context, { groq } = {}) {
    await context.route(/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//, async (r) => { const q = r.request(); const a = await this.handle(q.method(), q.url(), q.headers(), q.postData()); await r.fulfill({ status: a.status, body: a.body, headers: { 'access-control-allow-origin': '*', ...(a.headers || {}) } }).catch(() => {}); });
    await context.route(/^https:\/\/api\.groq\.com\//, async (r) => { const q = r.request(); if (q.url().endsWith('/models')) return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ data: [{ id: 'openai/gpt-oss-120b' }, { id: 'qwen/qwen3.8-27b' }] }) }); const b = JSON.parse(q.postData()); this.asked.push(b); const a = await groq(b); return r.fulfill({ status: a.status || 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: a.status ? a.body : JSON.stringify({ choices: [{ message: { content: JSON.stringify(a) } }], usage: { total_tokens: 2100 } }) }); });
  }
}
