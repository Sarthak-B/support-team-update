// The agent's brain: Claude Code (claude -p) when a Claude login is connected, Groq otherwise, and Groq as the
// stand-in when Claude is at its limit. Both get the same instructions and must return the same JSON.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { groqJson, AiError, GROQ_MODELS, readJson } from '../core/groq.mjs';
import { tokensOf } from '../core/text.mjs';

const env = (k) => (process.env[k] || '').trim();
const GROQ_MINUTE = 7800; // free plan: 8,000 tokens a minute for one model, question and answer together

export class Ai {
  constructor({ engine = 'auto', model = '', log = () => {} } = {}) {
    this.claude = !!(env('CLAUDE_CODE_OAUTH_TOKEN') || env('ANTHROPIC_API_KEY')) && engine !== 'groq';
    this.groq = !!env('GROQ_API_KEY');
    this.model = /^[\w.\-[\]]{2,60}$/.test(model) ? model : '';
    this.log = log;
    this.used = new Set();
    this.calls = 0;
  }

  get ready() { return this.claude || this.groq; }
  get name() { return [...this.used].join(' + ') || (this.claude ? 'Claude' : this.groq ? 'Groq' : ''); }
  // how much text fits in one request
  get room() { return this.claude ? 45000 : 3400; }

  async json({ system, prompt, shape, maxOut = 2200, temperature = 0.2 }) {
    if (!this.ready) throw new AiError('No AI is connected yet.', 'no-key');
    this.calls++;
    if (this.claude) {
      try {
        await ready();
        const data = await claudeJson({ system, prompt, shape, model: this.model });
        this.used.add('Claude');
        return data;
      } catch (e) {
        this.log(`Claude couldn't answer (${e.kind})${this.groq ? ', using Groq' : ''}`);
        this.claudeProblem = e;
        if (!this.groq) throw e;
        if (['limit', 'bad-key', 'missing'].includes(e.kind)) this.claude = false; // don't keep knocking
      }
    }
    if (tokensOf(system) + tokensOf(prompt) + maxOut > GROQ_MINUTE) throw new AiError('Too much for one request.', 'too-large');
    const r = await groqJson({ key: env('GROQ_API_KEY'), system, prompt, maxOut, temperature, models: env('GROQ_MODELS') ? env('GROQ_MODELS').split(',') : GROQ_MODELS, wait: true, onNote: this.log });
    this.used.add('Groq');
    return r.data;
  }

  // Runs one instruction over a long text, piece by piece. `pieces` are lines or paragraphs that stay whole.
  async over(pieces, ask, { room = this.room } = {}) {
    const groups = []; let cur = []; let size = 0;
    for (const p of pieces) {
      const c = tokensOf(p) + 2;
      if (cur.length && size + c > room) { groups.push(cur); cur = []; size = 0; }
      cur.push(p); size += c;
    }
    if (cur.length) groups.push(cur);
    const out = [];
    const go = async (g, i, n) => {
      try { out.push(await ask(g, i + 1, n)); } catch (e) {
        if (e.kind !== 'too-large' || (g.length === 1 && g[0].length < 1500)) throw e;
        const half = g.length > 1 ? [g.slice(0, Math.ceil(g.length / 2)), g.slice(Math.ceil(g.length / 2))] : [[g[0].slice(0, g[0].length / 2)], [g[0].slice(g[0].length / 2)]];
        for (const h of half) await go(h, i, n);
      }
    };
    for (let i = 0; i < groups.length; i++) await go(groups[i], i, groups.length);
    return out;
  }
}

// On GitHub's computers the Claude command is fetched the first time a job needs it, without passing it any keys
let cli;
const ready = () => (cli ||= new Promise((ok) => {
  if (env('CLAUDE_BIN') || !process.env.GITHUB_ACTIONS) { ok(); return; }
  execFile('claude', ['--version'], (no) => {
    if (!no) { ok(); return; }
    execFile('npm', ['i', '-g', '--silent', '--no-audit', '--no-fund', '@anthropic-ai/claude-code@2'], { timeout: 240000, env: { PATH: process.env.PATH, HOME: process.env.HOME } }, () => ok());
  });
}));

// claude -p with no tools, no settings and no session, in an empty folder. It only ever sees the text it is given.
export function claudeJson({ system, prompt, shape, model = '', timeout = 8 * 60000, bin = env('CLAUDE_BIN') || 'claude' }) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-ai-'));
  const args = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(shape), '--no-session-persistence', '--strict-mcp-config',
    '--disable-slash-commands', '--system-prompt', system, ...(model ? ['--model', model] : []), '--tools', ''];
  const keep = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
  const clean = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  return new Promise((ok, no) => {
    const p = spawn(bin, args, { cwd, env: clean, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    const done = (fn, v) => { clearTimeout(t); fs.rmSync(cwd, { recursive: true, force: true }); fn(v); };
    const t = setTimeout(() => { p.kill('SIGKILL'); done(no, new AiError('Claude took too long.', 'down')); }, timeout);
    p.on('error', () => done(no, new AiError('The Claude command isn’t installed here.', 'missing')));
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.stdin.on('error', () => {});
    p.on('close', () => {
      const j = readJson(out);
      if (j && !j.is_error) {
        const data = j.structured_output || readJson(j.result);
        if (data) return done(ok, data);
      }
      const why = `${j?.result || ''} ${err}`.slice(0, 600);
      const kind = /limit|quota|usage|credit|overloaded|429/i.test(why) ? 'limit' : /auth|sign(ed)? in|log ?in|401|403|token|api key/i.test(why) ? 'bad-key' : 'down';
      return done(no, new AiError({ limit: 'Claude’s plan is at its limit right now.', 'bad-key': 'Claude didn’t accept the login. Run claude setup-token again and paste the new one in Admin.', down: 'Claude didn’t return an answer.' }[kind], kind));
    });
    p.stdin.end(prompt);
  });
}
