// The agent's side of the desk's memory: a working copy of the "data" branch, where every record is locked.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { importDataKey, seal, unseal } from '../core/crypto.mjs';
import { COLLECTIONS, emptyDb, filePath, fromPath, label } from '../core/records.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHARED = new Set(['setting', 'campaign', 'page', 'session', 'question', 'answer', 'update', 'bank', 'log']); // the team writes these too

export class Store {
  constructor(dir, key) { this.dir = dir; this.key = key; this.db = emptyDb(); this.unread = 0; }

  static async open(dir = process.env.DATA_DIR || '.data', rawKey = process.env.SUPPORT_DATA_KEY || '') {
    return new Store(dir, await importDataKey(rawKey.trim())).load();
  }

  git(...args) { return execFileSync('git', ['-C', this.dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }

  async load() {
    this.db = emptyDb(); this.unread = 0;
    for (const col of COLLECTIONS) {
      const dir = path.join(this.dir, 'r', col);
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        const id = f.slice(0, -5);
        try { this.db[col][id] = await unseal(this.key, label(col, id), JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); } catch { this.unread++; }
      }
    }
    return this;
  }

  get settings() { return this.db.setting.main || {}; }

  async put(col, id, value) {
    if (!/^[\w.-]{1,80}$/.test(id)) throw new Error('Bad record name');
    this.db[col][id] = value;
    const file = path.join(this.dir, filePath(col, id));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(await seal(this.key, label(col, id), value)));
  }

  remove(col, id) {
    delete this.db[col][id];
    fs.rmSync(path.join(this.dir, filePath(col, id)), { force: true });
  }

  // The team may have saved while the agent was at work. Their changes are brought in first. If both changed the same
  // record, what the team changed stays (a replay link, a date) and the agent's own fields are added to it.
  async push(message = 'Agent update') {
    const lines = (out) => out.split('\n').filter(Boolean); const who = ['-c', 'user.name=Support Desk agent', '-c', 'user.email=actions@github.com'];
    this.git('add', '-A'); const mine = new Set(lines(this.git('diff', '--cached', '--no-renames', '--name-only', 'HEAD')));
    if (!mine.size) return false;
    for (let n = 0; ; n++) {
      this.git('fetch', '-q', 'origin', 'data'); const here = this.git('rev-parse', 'HEAD'); const there = this.git('rev-parse', 'FETCH_HEAD');
      if (here !== there) {
        for (const line of lines(this.git('diff', '--no-renames', '--name-status', here, there))) {
          const [how, f] = line.split('\t');
          if (mine.has(f)) await this.mix(f, here, there); else if (how === 'D') fs.rmSync(path.join(this.dir, f), { force: true }); else this.git('checkout', '-q', there, '--', f);
        }
        this.git('reset', '-q', '--soft', there); this.git('add', '-A');
      }
      if (!this.git('status', '--porcelain')) return false;
      this.git(...who, 'commit', '-q', '-m', message);
      try { this.git('push', '-q', 'origin', 'HEAD:data'); return true; } catch (e) {
        if (n === 7) throw e;
        this.git('reset', '-q', '--soft', 'HEAD~1'); await sleep(400 + Math.random() * 1500 * (n + 1));
      }
    }
  }

  async mix(f, here, there) {
    const p = fromPath(f); const file = path.join(this.dir, f); if (!p || !SHARED.has(p.col)) return; // only the agent writes these
    const read = async (rev) => { try { return await unseal(this.key, label(p.col, p.id), JSON.parse(this.git('show', `${rev}:${f}`))); } catch { return null; } };
    const was = await read(here); const theirs = await read(there); if (!theirs) return;
    const out = fs.existsSync(file) ? { ...this.db[p.col][p.id] } : null; if (!out) { this.git('checkout', '-q', there, '--', f); return; }
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(was || {})])) if (JSON.stringify(theirs[k]) !== JSON.stringify(was?.[k])) { if (theirs[k] === undefined) delete out[k]; else out[k] = theirs[k]; }
    await this.put(p.col, p.id, out);
  }
}
