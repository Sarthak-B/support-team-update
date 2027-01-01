// The agent's side of the desk's memory: a working copy of the "data" branch, where every record is locked.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { importDataKey, seal, unseal } from '../core/crypto.mjs';
import { COLLECTIONS, emptyDb, filePath, label } from '../core/records.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

  // The team may be saving at the same moment, so a refused push is rebased and tried again.
  async push(message = 'Agent update') {
    this.git('add', '-A');
    if (!this.git('status', '--porcelain')) return false;
    this.git('-c', 'user.name=Support Desk agent', '-c', 'user.email=actions@github.com', 'commit', '-q', '-m', message);
    for (let i = 0; i < 8; i++) {
      try { this.git('push', '-q', 'origin', 'HEAD:data'); return true; } catch (e) {
        if (i === 7) throw e;
        await sleep(600 + Math.random() * 1800 * (i + 1));
        this.git('fetch', '-q', 'origin', 'data');
        try { this.git('-c', 'user.name=Support Desk agent', '-c', 'user.email=actions@github.com', 'rebase', '-q', '-X', 'theirs', 'FETCH_HEAD'); } catch {
          try { this.git('rebase', '--abort'); } catch { /* nothing to undo */ }
          this.git('-c', 'user.name=Support Desk agent', '-c', 'user.email=actions@github.com', 'merge', '-q', '-X', 'ours', '-m', message, 'FETCH_HEAD');
        }
      }
    }
    return false;
  }
}
