// The team and the agent save to the same place, often at the same moment. Nobody's work may get lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../agent/store.mjs';
import { filePath } from '../core/records.mjs';
import { sh, world } from './world.mjs';

const open = async (w, name) => { const dir = path.join(w.dir, name); sh(w.dir, 'git', 'clone', '-q', '-b', 'data', '--depth', '1', `file://${path.join(w.dir, 'origin.git')}`, dir); return Store.open(dir, w.raw); };

test('a replay link added while the agent was at work stays', async () => {
  const w = await world(); await w.put('session', 's', { id: 's', title: 'Day 1', start: 'x', status: 'planned', note: 'old' }); await w.put('session', 'other', { id: 'other', title: 'Other' }); await w.put('update', 'gone', { id: 'gone', text: 'wrong' });
  const agent = await open(w, 'a'); await agent.put('session', 's', { ...agent.db.session.s, status: 'done', has: { captions: true } }); await agent.put('heard', 's', { id: 's', points: [1] });
  await w.put('session', 's', { id: 's', title: 'Day one', start: 'x', status: 'planned', replay_url: 'https://x.test/r' }); await w.put('session', 'other', { id: 'other', title: 'Other, renamed' }); await w.put('answer', 'n', { id: 'n', a: 'new' });
  fs.rmSync(path.join(w.dir, 'seed', filePath('update', 'gone'))); sh(path.join(w.dir, 'seed'), 'git', 'commit', '-qam', 'x'); sh(path.join(w.dir, 'seed'), 'git', 'push', '-q', path.join(w.dir, 'origin.git'), 'HEAD:data');
  assert.equal(await agent.push(), true);
  assert.deepEqual(await w.all('session'), { s: { id: 's', title: 'Day one', start: 'x', status: 'done', has: { captions: true }, replay_url: 'https://x.test/r' }, other: { id: 'other', title: 'Other, renamed' } });
  assert.deepEqual([await w.all('answer'), await w.all('heard'), await w.all('update')], [{ n: { id: 'n', a: 'new' } }, { s: { id: 's', points: [1] } }, {}], 'their new answer, the agent’s notes, and the update they removed');
  assert.equal(await agent.push(), false, 'nothing left to save');
});

test('two runs of the agent at once: both are saved', async () => {
  const w = await world(); await w.put('brief', 'c', { id: 'c', made_at: 1 }); const [a, b] = [await open(w, 'a'), await open(w, 'b')];
  await a.put('read', 'p1', { id: 'p1' }); await a.put('brief', 'c', { id: 'c', made_at: 2, offers: [1] }); await b.put('read', 'p2', { id: 'p2' }); await b.put('brief', 'c', { id: 'c', made_at: 3 }); b.remove('read', 'nothing');
  assert.deepEqual(await Promise.all([a.push(), b.push()]), [true, true]);
  assert.deepEqual(Object.keys(await w.all('read')).sort(), ['p1', 'p2']); const brief = (await w.all('brief')).c; assert.ok(brief.made_at === 3 ? !brief.offers : brief.made_at === 2 && brief.offers, 'one whole brief, never a mix of two');
});
