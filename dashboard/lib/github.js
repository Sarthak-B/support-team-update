// Talks to GitHub: the locked records on the "data" branch, the agent's runs and the repo's secrets.
import nacl from 'tweetnacl';
import { blake2b } from 'blakejs';

const te = new TextEncoder();
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export class RepoError extends Error { constructor(message, kind, status) { super(message); this.kind = kind; this.status = status; } }

export class Repo {
  constructor({ owner, repo, token = '' }) { this.base = `https://api.github.com/repos/${owner}/${repo}`; this.raw = `https://raw.githubusercontent.com/${owner}/${repo}`; this.token = token; this.etag = ''; }

  async call(path, { method = 'GET', body, accept = 'application/vnd.github+json', headers = {}, ok = [] } = {}) {
    let res;
    try {
      res = await fetch(this.base + path, {
        method, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
        headers: { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      });
    } catch { throw new RepoError('Can’t reach GitHub. Check the internet connection.', 'offline', 0); }
    if (res.ok || res.status === 304 || ok.includes(res.status)) return res;
    const text = await res.text().catch(() => '');
    if (res.status === 401) throw new RepoError('GitHub no longer accepts the desk’s key. Ask the admin to save a new one.', 'bad-key', 401);
    if ((res.status === 403 || res.status === 429) && /rate limit/i.test(text)) { const e = new RepoError('GitHub is asking the desk to slow down. Try again in a few minutes.', 'slow', res.status); e.wait = +res.headers.get('retry-after') || 20; throw e; }
    if (res.status === 403) throw new RepoError('The GitHub key isn’t allowed to do this.', 'not-allowed', 403);
    if (res.status === 404) throw new RepoError('GitHub couldn’t find that.', 'missing', 404);
    if (res.status === 409 || res.status === 422) throw new RepoError('Someone saved at the same moment.', 'clash', res.status);
    throw new RepoError(`GitHub answered with an error (${res.status}).`, 'down', res.status);
  }

  // ------------------------------------------------ records
  async tree() {
    const res = await this.call('/git/trees/data?recursive=1', { headers: this.etag ? { 'If-None-Match': this.etag } : {} });
    if (res.status === 304) return null;
    this.etag = res.headers.get('etag') || '';
    return (await res.json()).tree.filter((t) => t.type === 'blob').map((t) => ({ path: t.path, sha: t.sha, size: t.size }));
  }
  async blob(sha) { return (await this.call(`/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json' })).json(); }
  async file(path) { // newest version with its fingerprint
    const res = await this.call(`/contents/${path}?ref=data`, { ok: [404] });
    if (res.status === 404) return null;
    const j = await res.json();
    return { sha: j.sha, text: j.content ? new TextDecoder().decode(unb64(j.content)) : JSON.stringify(await this.blob(j.sha)) };
  }
  async put(path, text, sha, message = 'Update desk') {
    const res = await this.call(`/contents/${path}`, { method: 'PUT', body: { message, branch: 'data', content: b64(te.encode(text)), ...(sha ? { sha } : {}) } });
    return (await res.json()).content.sha;
  }
  async del(path, sha) { await this.call(`/contents/${path}`, { method: 'DELETE', body: { message: 'Update desk', branch: 'data', sha }, ok: [404] }); }

  // the access file is public (and locked), so it opens before anyone has signed in
  async access() {
    const t = this.token; this.token = '';
    try {
      const res = await this.call('/contents/access.json?ref=data', { accept: 'application/vnd.github.raw+json', ok: [404] });
      if (res.ok) return await res.json();
      if (res.status === 404) return null;
    } catch (e) { if (e.kind === 'offline') throw e; } finally { this.token = t; }
    return this.open('access.json');
  }
  // any locked file, without a key
  async open(path) {
    const res = await fetch(`${this.raw}/data/${path}?t=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
    if (!res) throw new RepoError('Can’t reach GitHub. Check the internet connection.', 'offline', 0);
    return res.ok ? res.json() : null;
  }

  async ensureData() {
    const has = await this.call('/git/ref/heads/data', { ok: [404] });
    if (has.ok) return;
    const post = async (path, body) => (await this.call(path, { method: 'POST', body })).json();
    const tree = await post('/git/trees', { tree: [{ path: 'README.md', mode: '100644', type: 'blob', content: 'The support desk’s memory. Every file here is locked (AES-256) and only opens inside the dashboard. Don’t edit it by hand.\n' }] });
    const commit = await post('/git/commits', { message: 'Start the desk’s memory', tree: tree.sha, parents: [] });
    await post('/git/refs', { ref: 'refs/heads/data', sha: commit.sha });
  }

  // ------------------------------------------------ the key's permissions, and secrets
  async check() {
    const res = await this.call('');
    const j = await res.json(); const miss = [];
    // GitHub reports what the owner may do, not what the key may do, so try it: a loose scrap of text that belongs to nothing
    if (!(await this.call('/git/blobs', { method: 'POST', body: { content: 'ok', encoding: 'utf-8' }, ok: [403, 404] })).ok) miss.push('Contents: Read and write');
    if (!(await this.call('/actions/secrets/public-key', { ok: [403, 404] })).ok) miss.push('Secrets: Read and write');
    if (!(await this.call('/actions/workflows?per_page=1', { ok: [403, 404] })).ok) miss.push('Actions: Read and write');
    return { miss, private: j.private };
  }
  async secrets() {
    const res = await this.call('/actions/secrets?per_page=100', { ok: [403, 404] });
    return res.ok ? new Map(((await res.json()).secrets || []).map((s) => [s.name, s.updated_at])) : null;
  }
  // GitHub only takes secrets sealed with the repo's own public key (X25519 + XSalsa20-Poly1305)
  async setSecrets(values) {
    const { key, key_id } = await (await this.call('/actions/secrets/public-key')).json();
    const pk = unb64(key);
    for (const [name, value] of Object.entries(values)) {
      const eph = nacl.box.keyPair(); const both = new Uint8Array(64);
      both.set(eph.publicKey); both.set(pk, 32);
      const box = nacl.box(te.encode(value), blake2b(both, undefined, 24), pk, eph.secretKey);
      const sealed = new Uint8Array(32 + box.length); sealed.set(eph.publicKey); sealed.set(box, 32);
      const res = await this.call(`/actions/secrets/${name}`, { method: 'PUT', body: { encrypted_value: b64(sealed), key_id }, ok: [403] });
      if (res.status === 403) throw new RepoError('The GitHub key can’t save secrets. Give it “Secrets: Read and write” on GitHub, then try again.', 'not-allowed', 403);
    }
  }
  async dropSecret(name) { await this.call(`/actions/secrets/${name}`, { method: 'DELETE', ok: [404] }); }

  // ------------------------------------------------ the agent's runs
  async start(kind, ref, job) {
    const inputs = { kind, ref, job };
    const go = (more) => this.call('/actions/workflows/agent.yml/dispatches', { method: 'POST', body: { ref: 'main', inputs, ...more } });
    let res;
    try { res = await go({ return_run_details: true }); } catch (e) {
      if (e.status === 422) res = await go({}); else if (e.kind === 'missing' || e.kind === 'not-allowed') throw new RepoError('The GitHub key can’t start the agent. It needs “Actions: Read and write”.', 'not-allowed', e.status); else throw e;
    }
    if (res.status === 200) { const j = await res.json().catch(() => ({})); if (j.workflow_run_id) return j.workflow_run_id; }
    for (let i = 0; i < 8; i++) { await pause(1500); const r = (await this.runs(15)).find((x) => x.title.includes(ref)); if (r) return r.id; }
    return 0;
  }
  async runs(n = 20) {
    const res = await this.call(`/actions/workflows/agent.yml/runs?per_page=${n}`, { ok: [404] });
    if (!res.ok) return [];
    return ((await res.json()).workflow_runs || []).map((r) => ({ id: r.id, title: r.display_title || r.name || '', event: r.event, status: r.status, result: r.conclusion, at: r.created_at, done: r.updated_at }));
  }
  async steps(id) {
    const j = await (await this.call(`/actions/runs/${id}/jobs`)).json(); const job = (j.jobs || [])[0];
    return job ? { status: job.status, result: job.conclusion, steps: (job.steps || []).map((s) => ({ name: s.name, status: s.status, result: s.conclusion })) } : { status: 'queued', steps: [] };
  }
  async stop(id) { await this.call(`/actions/runs/${id}/cancel`, { method: 'POST', ok: [409] }); }
}
