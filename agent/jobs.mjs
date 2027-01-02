// The agent's jobs. Each has three parts, so the dashboard can show where a run is:
//   collect    bring the raw material (open the page, download captions and chat)
//   understand read it with the AI and write what it found
//   then run.mjs saves everything to the desk in one go
import path from 'node:path';
import { newId } from '../core/crypto.mjs';
import * as P from '../core/prompts.mjs';
import { rows, when, DAY, matchSession, campaignState, notesOf, noteLine, sessionNews, showDate, showTime } from '../core/records.mjs';
import { clip, clock, detectLang, likeness, squash, tokensOf } from '../core/text.mjs';
import { CHAT, redact, passages, parsePlainTranscript, linksOf, speakersIn, splitChat, teamIn } from '../core/captions.mjs';
import { bareLink } from '../core/links.mjs';
import { Finder } from '../core/search.mjs';
import { settle } from '../core/reply.mjs';
import { withBrowser, readPage, pageText, PageError, textHash } from './page.mjs';
import { zoomReady, zoomToken, zoomHosts, recordings, wanted, captionsPending, fetchScript, ZoomError } from './zoom.mjs';
import { ROOM, canListen, collectSound, ffmpegReady, listen, needsEars, piecesOf, plan, soundFiles } from './ears.mjs';
import { buildBrief, applyBrief } from './brief.mjs';
import { openLinks } from './links.mjs';

const WORK = process.env.WORK_DIR || '.work';

const nowIso = () => new Date().toISOString();
const list = (x) => (Array.isArray(x) ? x : []);
const problem = (e) => ({ message: e.expected || e.kind ? e.message : 'Something went wrong while doing this.', hint: e.hint || '', kind: e.kind || '' });
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// Puts a line under Updates. A session has one line of its own, which is renewed when more is known about it.
async function tell(store, campaign, text, more = {}) {
  const same = more.session && rows(store.db, 'update').find((u) => u.kind === 'agent' && u.session === more.session);
  const id = same?.id || `a-${Date.now().toString(36)}${newId(4)}`;
  await store.put('update', id, { id, kind: 'agent', campaign: campaign || '', text, at: nowIso(), by: 'Agent', ...more });
}

// ---------------------------------------------------------------- pages and plans
const fromText = (p) => {
  const blocks = String(p.text || '').split(/\r?\n/).map((t) => ({ h: 0, t: redact(squash(t)) })).filter((b) => b.t);
  return { url: p.url || '', final_url: p.url || '', title: p.name || 'Plan', description: '', kind: 'plan', blocks, links: [], images: [], videos: [], forms: [], more: [], hash: textHash(blocks), read_at: nowIso() };
};

async function collectPages(store, ids, log) {
  const out = [];
  const pages = ids.map((id) => store.db.page[id]).filter(Boolean);
  const web = pages.filter((p) => !p.text);
  for (const p of pages.filter((x) => x.text)) out.push({ id: p.id, read: fromText(p) });
  if (web.length) {
    await withBrowser(async (ctx) => {
      for (const p of web) {
        try { out.push({ id: p.id, read: await readPage(ctx, p.url) }); } catch (e) {
          if (!e.expected) log(`A page failed: ${e.name}`);
          out.push({ id: p.id, error: e.expected ? problem(e) : problem(new PageError('The page couldn’t be read.', 'Try again, or paste its text as a plan.')) });
        }
      }
    });
  }
  log(`Opened ${out.filter((x) => x.read).length} of ${pages.length}`);
  return out;
}

const sniff = (t) => (/refund|money.?back|cancel/i.test(t) ? 'refund' : /₹|\brs\.?\s?\d|\$\s?\d|\bemi\b|per month/i.test(t) ? 'price' : /bonus/i.test(t) ? 'bonus'
  : /\b\d{1,2}(st|nd|rd|th)?\s*(&|and|-|to)?\s*\d{0,2}(st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b\d{1,2}(:\d\d)?\s?(am|pm)\b/i.test(t) ? 'date'
    : /eligib|only for|must|need to be|limited|valid|condition|terms/i.test(t) ? 'condition' : /guarantee|you('| wi)ll (get|have)/i.test(t) ? 'promise' : '');

async function readFacts(ai, read, log) {
  const text = pageText(read, { pictures: ai.claude ? 20000 : 6000 });
  if (!ai.ready) {
    return read.blocks.map((b) => ({ k: sniff(b.t), t: clip(b.t.replace(/\n/g, ' '), 260), q: '' })).filter((f) => f.k && f.t.length > 8).slice(0, 60);
  }
  const parts = await ai.over(text.split('\n'), (lines, part, n) => ai.json({
    system: P.PAGE_SYSTEM, prompt: P.pagePrompt({ url: read.final_url, title: read.title, part, parts: n, text: lines.join('\n') }), shape: P.PAGE_SHAPE, maxOut: 2400,
  }));
  const seen = []; const facts = [];
  for (const f of parts.flatMap((p) => list(p.facts))) {
    const t = squash(f.t);
    if (!t || t.length < 6 || seen.some((s) => s === t.toLowerCase())) continue;
    seen.push(t.toLowerCase());
    facts.push({ k: f.k || 'other', t: clip(t, 420), q: clip(f.q || '', 200) });
  }
  log(`${facts.length} facts noted`);
  return facts.slice(0, 160);
}

// What changed on a page since last time, line by line
export function pageChanges(before, after) {
  const key = (t) => t.toLowerCase().replace(/\s+/g, ' ').trim();
  const lines = (r) => new Map(list(r?.blocks).flatMap((b) => b.t.split('\n')).map((t) => squash(t)).filter((t) => t.length > 3 && !/^[\d\s:.]+$/.test(t)).map((t) => [key(t), t]));
  const A = lines(before); const B = lines(after);
  return { added: [...B].filter(([k]) => !A.has(k)).map(([, t]) => clip(t, 200)).slice(0, 12), gone: [...A].filter(([k]) => !B.has(k)).map(([, t]) => clip(t, 200)).slice(0, 12) };
}

async function understandPages(ctx, items) {
  const { store, ai, log } = ctx;
  const { db } = store; const touched = new Set(); const report = [];
  for (const it of items) {
    const p = db.page[it.id];
    if (!p) continue;
    if (it.error) {
      const old = db.read[it.id] || { id: it.id, url: p.url, blocks: [], facts: [] };
      await store.put('read', it.id, { ...old, problem: it.error, tried_at: nowIso() });
      report.push({ id: it.id, ...it.error });
      continue;
    }
    const before = db.read[it.id];
    const { thumb, ...read } = it.read;
    const changed = before?.hash && before.hash !== read.hash ? pageChanges(before, read) : null;
    let facts = before?.facts || [];
    if (!before?.hash || changed || !before.ai || it.force) {
      try { facts = await readFacts(ai, read, log); } catch (e) { ctx.aiProblem = problem(e); facts = await readFacts({ ready: false }, read, log); }
    }
    await store.put('read', it.id, { id: it.id, ...read, facts, ai: ctx.aiProblem ? '' : ai.name, ...(changed ? { changed, changed_at: nowIso() } : { changed: before?.changed, changed_at: before?.changed_at }) });
    if (thumb) await store.put('thumb', it.id, { id: it.id, img: thumb });
    if (changed && (changed.added.length || changed.gone.length)) await tell(store, p.campaign, `The page “${clip(read.title, 60)}” changed.`, { changed, page: it.id });
    else if (!before?.hash && !p.campaign) await tell(store, '', `Read “${clip(read.title || p.name || p.url, 60)}”: ${count(facts.length, 'fact')} support can use.`, { page: it.id }); // a campaign's pages are told with its brief
    if (p.campaign && db.campaign[p.campaign]) touched.add(p.campaign);
    report.push({ id: it.id, title: clip(read.title, 80), lines: read.blocks.length, facts: facts.length, changed: !!changed });
  }
  for (const cid of touched) await rebrief(ctx, cid);
  return report;
}

async function rebrief(ctx, cid) {
  const { store, ai, log } = ctx;
  if (!ai.ready) return;
  try {
    const was = store.db.brief[cid];
    const brief = await buildBrief({ db: store.db, cid, ai, log });
    if (!brief) return;
    const notes = await applyBrief({ store, cid, brief, newId });
    const q = notes.find((n) => n.startsWith('questions:'));
    const live = brief.live_only.length - list(was?.live_only).length;
    const bits = [];
    if (!was) bits.push(`The brief for ${store.db.campaign[cid].name} is ready: ${brief.questions.length} likely questions, ${brief.mixups.length} things customers may misread.`);
    if (live > 0) bits.push(`Sir offered or promised ${brief.live_only.length} ${brief.live_only.length === 1 ? 'thing that isn’t' : 'things that aren’t'} on the page.`);
    if (q) bits.push(`${q.split(':')[1]} ${q.endsWith(':1') ? 'question needs' : 'questions need'} an answer from a senior.`);
    if (bits.length) await tell(store, cid, bits.join(' '));
  } catch (e) { ctx.aiProblem = problem(e); log(`The brief wasn't finished: ${e.kind || e.name}`); }
}

// Campaigns whose brief is older than what the team said since: an update, an answer, a note, or one that was taken back
export function outdated(db) {
  return rows(db, 'campaign').filter((c) => {
    const b = db.brief[c.id];
    if (!b || c.hidden || !['on', 'upcoming'].includes(campaignState(c, db))) return false;
    const said = [...rows(db, 'update').filter((u) => u.campaign === c.id && u.kind !== 'agent'), ...rows(db, 'answer').filter((a) => a.campaign === c.id)];
    return Math.max(0, when(c.note_at), ...said.map((x) => when(x.at))) > when(b.made_at) || [...new Set(JSON.stringify(b).match(/"[ua]:[\w-]+"/g) || [])].some((x) => { const [k, id] = x.slice(1, -1).split(':'); return !db[k === 'u' ? 'update' : 'answer'][id]; });
  }).map((c) => c.id);
}

// ---------------------------------------------------------------- sessions
const sec = (t) => String(t || '').replace(/[[\]]/g, '').split(':').reduce((a, b) => a * 60 + (Number(b) || 0), 0);

// A short fingerprint of what was said, to spot the same recorded webinar played again
export function voiceprint(script) {
  const w = list(script.passages).map((p) => p.text).join(' ').toLowerCase().match(/[a-z\u0900-\u097F]{2,}/g) || [];
  const mins = new Array(48).fill(0xffffffff);
  for (let i = 0; i + 4 <= w.length; i++) {
    let h = 2166136261;
    for (const ch of w.slice(i, i + 4).join(' ')) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
    for (let k = 0; k < 48; k++) { const x = (Math.imul(h, 2 * k + 1) + Math.imul(k, 0x9e3779b1)) >>> 0; if (x < mins[k]) mins[k] = x; }
  }
  return w.length > 200 ? mins : [];
}
export const sameVoice = (a, b) => (a?.length && b?.length ? a.filter((x, i) => x === b[i]).length / a.length : 0);

// A recording the agent listens to itself comes in pieces of ten minutes, the most important ones first.
//   ears: all (when each piece starts), heard (those written down so far), left (more to come)
//   passages that came from the recording have rec; the others are still Zoom's captions
const piecewise = (k) => list(k?.ears?.heard).length > 0;
const pieceOf = (k, t) => [...list(k.ears?.all)].reverse().find((t0) => t0 <= t) ?? 0;

// The same point said twice is one point
function tidy(all) {
  const points = [];
  for (const x of [...all].sort((a, b) => a.t - b.t)) {
    const twin = points.find((y) => y.k === x.k && likeness(y.text, x.text) > 0.82);
    if (twin) { twin.again = (twin.again || 0) + 1; continue; }
    points.push({ ...x });
  }
  return points.slice(0, 200);
}

// The AI goes through some of what was said, together with what the team posted in the chat meanwhile
async function goThrough(ctx, s, script, said, from = 0) {
  const marks = said.map((p) => ({ p, line: `[${clock(p.t0)}] ${p.text}` })); const at = new Map(marks.map((m) => [m.line, m.p])); const { ai } = ctx; const opens = new Map(linksOf(script).map((l) => [bareLink(l.url), l.title]));
  return ai.over(marks.map((m) => m.line), async (lines, part, n) => {
    const t0 = part === 1 ? from : at.get(lines[0])?.t0 ?? from;
    const t1 = at.get(lines.at(-1))?.t1 ?? t0 + 600;
    const chat = list(script.host).filter((m) => !m.private && m.t >= t0 - 30 && m.t <= t1 + 60).map((m) => `[${clock(m.t)}] ${clip(m.text.replace(/\n/g, ' '), 260)}${list(m.links).map((u) => opens.get(bareLink(u))).filter(Boolean).map((t) => ` (opens “${clip(t, 80)}”)`).join('')}`).join('\n');
    const r = await ai.json({ system: P.HEARD_SYSTEM, prompt: P.heardPrompt({ title: s.title, part, parts: n, from: from > 0 ? clock(t0) : '', text: lines.join('\n'), chat: ai.claude ? chat : clip(chat, 2400) }), shape: P.HEARD_SHAPE, maxOut: 2400 });
    return { about: squash(r.about), points: list(r.points).map((x) => ({ t: Math.min(Math.max(sec(x.t), t0), t1), k: x.k || 'other', text: clip(x.text, 420), said: clip(x.said || '', 200), sure: x.sure !== false })).filter((x) => x.text) };
  }, { room: ai.claude ? 45000 : 3700 }); // ten minutes of Hindi fit in one request
}

export async function hear(ctx, sid, { again = false } = {}) {
  const { store, ai, log } = ctx; const { db } = store;
  const s = db.session[sid]; const script = db.script[sid];
  if (!s || !script) return null;
  if (script.print?.length && !script.ears?.left && !(again && db.heard[sid])) { // asked to go through it again: then it really does
    const twin = rows(db, 'script').find((o) => o.id !== sid && db.heard[o.id]?.ai && !o.ears?.left && sameVoice(o.print, script.print) > 0.62);
    if (twin) {
      await store.put('heard', sid, { ...db.heard[twin.id], id: sid, made_at: nowIso(), same_as: twin.id, asked: await groupAsked(ctx, s, script) });
      log('Same recording as an earlier session: its notes were reused');
      return db.heard[sid];
    }
  }
  const was = again ? null : db.heard[sid]; const bits = piecewise(script);
  const read = bits ? [...list(was && (was.read || script.ears.first))] : []; const todo = bits ? script.ears.heard.filter((t0) => !read.includes(t0)) : [];
  if (bits && !todo.length) return was;
  let points = bits ? list(was?.points) : []; const about = new Map(bits ? list(was?.parts) : []); let did = 0; let trouble = null;
  // Claude takes all new pieces at once. Groq's limits are small, so there it is one by one, and what is done is kept.
  for (const group of !bits ? [null] : ai.claude ? [todo] : todo.map((t0) => [t0])) {
    try {
      const said = group ? list(script.passages).filter((p) => p.rec && group.includes(pieceOf(script, p.t0))) : list(script.passages);
      const parts = said.length ? await goThrough(ctx, s, script, said, group ? group[0] : 0) : [];
      if (group) { points = points.filter((p) => !group.includes(pieceOf(script, p.t))); read.push(...group); } // what Zoom's captions had made of these minutes goes
      points = tidy([...points, ...parts.flatMap((p) => p.points)]); about.set(group ? group[0] : 0, parts.map((p) => p.about).filter(Boolean).join(' ')); did++;
    } catch (e) { if (!did) throw e; trouble = e; break; }
  }
  if (trouble) ctx.aiProblem = problem(trouble);
  log(`${points.length} points so far`);
  const heard = {
    id: sid, made_at: nowIso(), ai: ai.name, about: [...about].sort((a, b) => a[0] - b[0]).map(([, t]) => t).filter(Boolean), points, asked: list(was?.asked).length ? was.asked : await groupAsked(ctx, s, script),
    ...(bits ? { read: read.sort((a, b) => a - b), parts: [...about] } : {}),
    stats: { minutes: Math.round((list(script.passages).at(-1)?.t1 || 0) / 60), chat: list(script.host).length, asked: list(script.asked).length },
  };
  await store.put('heard', sid, heard);
  return heard;
}

// Sessions with something in them that no AI has gone through yet, newest first
export function unread(db) {
  return rows(db, 'script').filter((k) => {
    const s = db.session[k.id]; const h = db.heard[k.id]; if (!s || s.hidden) return false;
    if (piecewise(k)) { const read = list(h && (h.read || k.ears.first)); return k.ears.heard.some((t0) => !read.includes(t0)); }
    return !h && !k.ears?.left && !!(k.passages?.length || k.host?.length); // garbled captions wait while the recording itself can still be listened to
  }).sort((a, b) => when(db.session[b.id].start) - when(db.session[a.id].start)).map((k) => k.id);
}

async function groupAsked(ctx, s, script) {
  const asked = list(script.asked);
  if (!asked.length) return [];
  const plain = asked.slice(0, 15).map((a) => ({ q: clip(a.text, 200), n: 1, example: clip(a.text, 200) }));
  if (!ctx.ai.ready || asked.length < 6) return plain;
  try {
    let used = 0; const lines = [];
    for (const a of asked) { const l = `- ${clip(a.text.replace(/\n/g, ' '), 160)}`; used += tokensOf(l); if (used > (ctx.ai.claude ? 20000 : 3600)) break; lines.push(l); }
    const r = await ctx.ai.json({ system: P.ASKED_SYSTEM, prompt: P.askedPrompt({ title: s.title, text: lines.join('\n') }), shape: P.ASKED_SHAPE, maxOut: 1500 });
    return list(r.groups).map((g) => ({ q: clip(g.q, 200), n: Math.max(1, g.n | 0), example: clip(g.example || '', 200) })).filter((g) => g.q).slice(0, 15);
  } catch { return plain; }
}

const BEGAN = Date.now();
async function understandSessions(ctx, ids, opts) {
  const report = []; const touched = new Set(); const { store } = ctx; const { db } = store;
  for (const id of ids) {
    const s = db.session[id];
    if (!s || (report.length && Date.now() - BEGAN > 30 * 60000)) continue; // the rest gets its turn in the next run
    try {
      const h = ctx.ai.ready ? await hear(ctx, id, opts) : null; const more = !!db.script[id]?.ears?.left;
      if (h && !h.same_as) {
        const line = rows(db, 'update').find((u) => u.kind === 'agent' && u.session === id);
        if (h.points.length || !more) await tell(store, s.campaign, sessionNews(db, id), { session: id, ...(line && more ? { at: line.at } : {}) }); // news the first time and at the end, renewed quietly in between
      }
      if (s.campaign) touched.add(s.campaign);
      report.push({ id, title: s.title, points: h?.points.length || 0 });
    } catch (e) { ctx.aiProblem = problem(e); ctx.log(`A session wasn't finished: ${e.kind || e.name}`); report.push({ id, title: s.title, ...problem(e) }); }
  }
  for (const cid of touched) await rebrief(ctx, cid);
  return report;
}

// Which campaign does a new recording belong to? Only an obvious match is made; the rest is left for the team.
export function guessCampaign(db, topic, start) {
  let best = ''; let top = 0;
  for (const c of rows(db, 'campaign')) {
    const names = [c.name, db.brief[c.id]?.name].filter(Boolean);
    const like = Math.max(...names.map((n) => likeness(n, topic)), 0);
    const near = rows(db, 'session').some((s) => s.campaign === c.id && Math.abs(when(s.start) - when(start)) < 20 * 3600000) ? 0.2 : 0;
    const fresh = campaignState(c, db, when(start)) === 'ended' ? -0.2 : 0;
    if (like + near + fresh > top) { top = like + near + fresh; best = c.id; }
  }
  return top >= 0.5 ? best : '';
}

async function collectZoom(ctx, { days, count: only = false }) {
  const { store, log } = ctx; const { db } = store; const z = store.settings.zoom || {};
  const token = await zoomToken();
  const hosts = String(z.hosts || '').split(/[\s,]+/).filter((h) => h.includes('@'));
  const names = hosts.length ? hosts : await zoomHosts(token);
  const found = []; const problems = [];
  for (const h of names) {
    try { found.push(...(await recordings(h, token, days)).filter((m) => wanted(m, z))); } catch (e) {
      if (['zoom-scope', 'zoom-key'].includes(e.kind) || names.length === 1) throw e;
      problems.push(problem(e));
    }
  }
  if (only) return { accounts: names.length, webinars: found.length };
  found.sort((a, b) => when(b.start_time) - when(a.start_time));
  const done = new Set(rows(db, 'session').filter((s) => s.zoom?.uuid && (s.has?.captions || s.no_captions)).map((s) => s.zoom.uuid));
  const fresh = found.filter((m) => !done.has(m.uuid));
  const ears = canListen() && z.ears !== 'never'; const items = []; const queue = []; const talks = []; let waiting = 0;
  for (const m of fresh) {
    if (items.length >= 12) break;
    if (captionsPending(m, ears)) { waiting++; continue; }
    const { cues, chat, ...script } = await fetchScript(m, token);
    const it = { uuid: m.uuid, zid: String(m.id || ''), topic: m.topic, start: m.start_time, minutes: m.duration, share: m.share_url || '', host: m.host, script, unclear: needsEars(cues, z.ears || 'auto', m.duration || 0) && soundFiles(m).length > 0 };
    if (it.unclear) {
      const print = voiceprint(script); // a recorded webinar that is played again was listened to before
      it.twin = rows(db, 'script').find((o) => o.source === 'recording' && !o.ears?.left && sameVoice(o.print, print) > 0.62)?.id || '';
      if (ears && !it.twin) queue.push({ m, uuid: m.uuid, start: m.start_time, script, pieces: piecesOf(m), heard: () => false });
    }
    items.push(it); talks.push({ chat, voices: speakersIn(cues), give: (said) => Object.assign(script, said) });
  }
  const chats = await oldChats(ctx, found, token, days, talks);
  // Who is on the team shows in all chats together: someone who keeps posting our links in one webinar is known in the others
  const team = store.settings.team_names; const known = new Set(rows(db, 'script').flatMap((k) => list(k.chat?.names)));
  for (const t of talks) splitChat(t.chat, team, teamIn(t.chat, team, t.voices)).chat.names.forEach((n) => known.add(n));
  for (const t of talks) t.give(splitChat(t.chat, team, teamIn(t.chat, team, [...t.voices, ...known])));
  for (const k of rows(db, 'script').filter((x) => x.ears?.left)) {
    const m = found.find((x) => x.uuid === db.session[k.id]?.zoom?.uuid); const some = piecewise(k) || k.ears.upTo > 0;
    // Zoom no longer lists it, or it couldn't be listened to for too long: Zoom's captions will have to do
    if (!m || Date.now() - when(k.ears.since) > (some ? 6 * DAY : 30 * 3600000)) { await store.put('script', k.id, { ...k, ears: { ...k.ears, left: false } }); continue; }
    if (ears) queue.push({ m, id: k.id, start: m.start_time, script: k, pieces: piecesOf(m), heard: (t0) => list(k.ears.heard).includes(t0) || t0 < (k.ears.upTo || 0) });
  }
  const last = db.job.watch?.result?.sound; const sound = []; // nothing is downloaded while Groq's limit is known to be closed
  const chosen = queue.length && !(when(last?.until) > Date.now()) && (await ffmpegReady()) ? plan(queue, last?.slow ? ROOM.free : ROOM.paid) : [];
  for (const [n, q] of queue.entries()) {
    const want = chosen.filter((c) => c.q === q).map((c) => c.p); if (!want.length) continue; let got = [];
    try { got = await collectSound(q.m, token, path.join(WORK, 'sound', String(n)), want); } catch (e) { log(`The sound of a recording couldn't be used: ${e.kind || e.name}`); }
    for (const f of got) sound.push({ ...f, id: q.id, uuid: q.uuid, all: q.pieces.map((p) => p.t0), turn: chosen.findIndex((c) => c.q === q && c.p.t0 === f.t0) });
    // a recording that can't be had three times doesn't take anyone's turn any more
    if (!got.length && q.id) { const fails = (q.script.ears.fails || 0) + 1; await store.put('script', q.id, { ...q.script, ears: { ...q.script.ears, fails, left: fails < 3 } }); }
  }
  sound.sort((a, b) => a.turn - b.turn);
  log(`Zoom: ${names.length} accounts, ${found.length} webinars, ${items.length} new, ${waiting} waiting for captions, ${queue.length} to listen to, ${sound.length * 10} minutes of them now`);
  return { items, chats, sound, accounts: names.length, webinars: found.length, waiting, left: Math.max(0, fresh.length - items.length - waiting), problems };
}

// Chats that were read before the desk kept every link are read again, once. Only what came from the chat is renewed.
async function oldChats(ctx, found, token, days, talks) {
  const { store, log } = ctx; const { db } = store; const out = [];
  for (const k of rows(db, 'script').filter((x) => !(x.chat?.v >= CHAT) && db.session[x.id]?.zoom?.uuid).slice(0, 60)) {
    const s = db.session[k.id]; const m = found.find((x) => x.uuid === s.zoom.uuid);
    if (!m) { const age = (Date.now() - when(s.start)) / DAY; if (age < days - 1 || age >= 119) out.push({ id: k.id, links: linksOf(k), chat: { v: CHAT, messages: 0 } }); continue; } // Zoom doesn't have it any more
    try {
      const { cues, chat } = await fetchScript(m, token); const it = { id: k.id, again: true }; out.push(it);
      talks.push({ chat, voices: speakersIn(cues), give: (said) => Object.assign(it, chat.length ? said : { links: linksOf(k), chat: said.chat }) });
    } catch (e) { log(`A chat couldn't be read again: ${e.kind || e.name}`); }
  }
  return out;
}
async function placeChats(ctx, chats) {
  const { store } = ctx; const { db } = store; let n = 0;
  for (const { id, again, ...said } of chats) { const k = db.script[id]; if (!k) continue; await store.put('script', id, { ...k, ...said }); if (again) n++; }
  return n;
}
// Tells the team how many links they can now ask for, and renews the lines of those sessions
async function tellLinks(ctx, ids) {
  const { store } = ctx; const { db } = store; const sure = new Set();
  for (const id of ids) {
    linksOf(db.script[id]).filter((l) => l.by === 'team').forEach((l) => sure.add(bareLink(l.url)));
    const line = rows(db, 'update').find((u) => u.kind === 'agent' && u.session === id); if (line && db.heard[id]) await tell(store, db.session[id].campaign, sessionNews(db, id), { session: id, at: line.at });
  }
  if (sure.size) await tell(store, '', `Went through the chat of ${count(ids.length, 'past webinar')} again and kept every link: ${count(sure.size, 'link')} the team posted. Ask for any of them in your own words.`);
}

async function placeRecordings(ctx, items) {
  const { store } = ctx; const { db } = store; const placed = new Map();
  for (const it of items) {
    const was = matchSession(rows(db, 'session'), { start: it.start, topic: it.topic, uuid: it.uuid });
    const id = was?.id || `z-${newId(8)}`;
    const any = it.script.passages.length || it.script.host.length || it.script.links.length;
    await store.put('session', id, {
      ...(was || { id, title: clip(it.topic || 'Webinar', 90), campaign: guessCampaign(db, it.topic, it.start), start: it.start, minutes: it.minutes, from: 'zoom', by: 'Agent', created_at: nowIso() }),
      status: 'done', zoom: { uuid: it.uuid, id: it.zid, topic: it.topic, share_url: it.share, host: it.host },
      has: { captions: !!it.script.passages.length, chat: !!(it.script.host.length || it.script.asked.length) }, ...(it.script.passages.length ? {} : { no_captions: true }),
    });
    const twin = it.twin && db.script[it.twin];
    const script = { id, ...it.script, print: voiceprint(it.script), ...(twin ? { passages: twin.passages, source: 'recording' } : it.unclear ? { unclear: true, ears: { left: canListen() && ctx.store.settings.zoom?.ears !== 'never', since: nowIso() } } : {}) };
    if (any || it.unclear) await store.put('script', id, script);
    placed.set(it.uuid, id);
  }
  return placed;
}

// Listens to the chosen pieces, and puts what was really said in place of captions that couldn't follow the Hindi
async function listenTo(ctx, sound, placed) {
  const { store, log } = ctx; const { db } = store;
  const names = (id) => { const c = db.session[id]?.campaign; const b = db.brief[c] || {}; return [db.campaign[c]?.name, ...list(b.offers).map((o) => o.name), ...list(b.bonuses).map((o) => o.name)].filter(Boolean).slice(0, 10); };
  const todo = sound.map((p) => ({ ...p, id: p.id || placed.get(p.uuid) })).filter((p) => db.script[p.id]).map((p) => ({ ...p, names: names(p.id) }));
  if (!todo.length) return null;
  const { done, tired, until } = await listen(todo, { log });
  for (const id of new Set(done.map((p) => p.id))) {
    const k = db.script[id]; const s = db.session[id]; const got = done.filter((p) => p.id === id); const { all } = got[0];
    const { upTo = 0, part, ...ears } = k.ears; const first = ears.first || all.filter((t0) => t0 < upTo); // the first version of the agent listened from the start on
    const heard = [...new Set([...list(ears.heard), ...first, ...got.map((p) => p.t0)])].sort((a, b) => a - b); const now = { ...k, ears: { ...ears, first, all, heard, left: heard.length < all.length } };
    const kept = list(k.passages).map((p) => (p.t0 < upTo ? { ...p, rec: true } : p)).filter((p) => p.rec || !heard.includes(pieceOf(now, p.t0)) || got.some((g) => g.refused && g.t0 === pieceOf(now, p.t0)));
    const all2 = [...kept, ...got.flatMap((p) => passages(p.cues).map((x) => ({ ...x, rec: true })))].sort((a, b) => a.t0 - b.t0).map((p, i) => ({ ...p, id: i }));
    await store.put('script', id, { ...now, passages: all2, zoom_words: undefined, ...(now.ears.left ? {} : { source: 'recording', unclear: false }), print: k.print?.length ? k.print : voiceprint({ passages: all2 }) });
    if (!s.has?.captions || s.no_captions) await store.put('session', id, { ...s, has: { ...s.has, captions: true }, no_captions: undefined });
  }
  log(`Listened to ${done.length * 10} minutes${tired ? '. Groq’s limit is reached, the rest follows' : ''}`);
  return { minutes: done.length * 10, slow: tired, ...(until ? { until: new Date(until).toISOString() } : {}) };
}

// How many sessions the AI goes through in one run. Groq's free limits are shared with the replies, so there it is fewer.
function turn(ctx, ids) {
  let room = ctx.ai.claude ? 60 : 16; const { db } = ctx.store;
  const cost = (id) => { const k = db.script[id]; return piecewise(k) ? k.ears.heard.length - list(db.heard[id] && (db.heard[id].read || k.ears.first)).length : Math.ceil(list(k.passages).reduce((n, p) => n + tokensOf(p.text), 0) / (ctx.ai.claude ? 9000 : 2800)) || 1; };
  return ids.filter((id, i) => { const c = cost(id); if (i && c > room) return false; room -= c; return true; });
}

// ---------------------------------------------------------------- the jobs
export const JOBS = {
  page: {
    async collect(ctx, job) { return { pages: await collectPages(ctx.store, list(job.ids), ctx.log) }; },
    async understand(ctx, job, s) { s.report = await understandPages(ctx, s.pages.map((p) => ({ ...p, force: job.force }))); },
  },

  campaign: {
    async understand(ctx, job, s) { await rebrief(ctx, job.id); s.report = [{ id: job.id, title: ctx.store.db.campaign[job.id]?.name }]; },
  },

  // captions or chat someone uploaded by hand, or a session to go through again
  session: {
    async collect(ctx, job) {
      const sc = ctx.store.db.script[job.id];
      if (!sc) throw Object.assign(new Error('There are no captions for this session yet.'), { expected: true, hint: 'Upload the closed caption file (.vtt) from the Zoom recording.' });
      if (sc.raw) { const cues = parsePlainTranscript(sc.raw); delete sc.raw; sc.passages = passages(cues); }
      if (!sc.links) sc.links = linksOf(sc);
      if (!sc.print) sc.print = voiceprint(sc);
      await ctx.store.put('script', job.id, sc);
      return {};
    },
    async understand(ctx, job, s) { await openLinks(ctx.store); s.report = await understandSessions(ctx, [job.id], { again: true }); },
  },

  // every half hour: new recordings, and pages that changed
  watch: {
    async collect(ctx, job) {
      const s = { zoom: null, pages: [] };
      const first = !rows(ctx.store.db, 'session').some((x) => x.zoom?.uuid);
      if (zoomReady()) {
        const age = (k) => (Date.now() - when(ctx.store.db.session[k.id]?.start)) / DAY; const all = rows(ctx.store.db, 'script'); const unheard = all.filter((k) => k.ears?.left).map(age); const unread = all.filter((k) => !(k.chat?.v >= CHAT) && ctx.store.db.session[k.id]?.zoom?.uuid).map(age);
        try { s.zoom = await collectZoom(ctx, { days: job.days || (first ? 30 : Math.ceil(Math.max(9, Math.min(39, Math.max(0, ...unheard)), Math.min(120, Math.max(0, ...unread))) + 1)) }); } catch (e) { s.zoomProblem = problem(e); ctx.log(`Zoom: ${e.kind || e.name}`); }
      }
      const due = rows(ctx.store.db, 'page').filter((p) => p.url && !p.text && !p.hidden && (!p.campaign || ['on', 'upcoming'].includes(campaignState(ctx.store.db.campaign[p.campaign] || {}, ctx.store.db)))
        && Date.now() - Math.max(when(ctx.store.db.read[p.id]?.read_at), when(ctx.store.db.read[p.id]?.tried_at)) > (p.campaign ? 20 : 7 * 24) * 3600000).slice(0, 12);
      if (due.length) s.pages = await collectPages(ctx.store, due.map((p) => p.id), ctx.log);
      return s;
    },
    async understand(ctx, job, s) {
      const placed = await placeRecordings(ctx, s.zoom?.items || []); const last = ctx.store.db.job.watch?.result?.sound;
      const again = await placeChats(ctx, s.zoom?.chats || []); const opened = await openLinks(ctx.store);
      if (again) await tellLinks(ctx, s.zoom.chats.filter((c) => c.again).map((c) => c.id));
      const sound = await listenTo(ctx, s.zoom?.sound || [], placed);
      // whatever nobody has gone through yet, also from earlier runs when the AI was at its limit
      const heard = await understandSessions(ctx, ctx.ai.ready ? turn(ctx, unread(ctx.store.db)) : []);
      // unchanged pages only get a new "last read" time once a day; no AI, no noise
      const pages = await understandPages(ctx, s.pages.filter((p) => p.error || ctx.store.db.read[p.id]?.hash !== p.read.hash || !ctx.store.db.read[p.id]?.ai));
      for (const p of s.pages) { const r = ctx.store.db.read[p.id]; if (!p.error && r && r.hash === p.read.hash) await ctx.store.put('read', p.id, { ...r, read_at: p.read.read_at, problem: undefined }); }
      const behind = ctx.ai.ready ? outdated(ctx.store.db).slice(0, 3) : []; for (const cid of behind) await rebrief(ctx, cid);
      s.quiet = !heard.length && !pages.length && !s.zoomProblem && !s.pages.length && !behind.length && !sound && !again && !opened.tried;
      s.report = [...heard, ...pages];
      if (again || placed.size) { // only numbers: what the links are stays locked
        const all = [...new Map([...(s.zoom.chats || []).map((c) => c.id), ...placed.values()].flatMap((id) => linksOf(ctx.store.db.script[id])).map((l) => [bareLink(l.url), l])).values()];
        console.log(`::notice title=Chats::${again} read again, ${placed.size} new, ${all.length} links, ${all.filter((l) => l.by === 'team').length} from the team, ${opened.found} of ${opened.tried} opened`);
      }
      s.result = { chats: CHAT, zoom: s.zoom ? { accounts: s.zoom.accounts, webinars: s.zoom.webinars, added: placed.size, waiting: s.zoom.waiting, left: s.zoom.left } : null, zoom_problem: s.zoomProblem || null, sound: sound || { minutes: 0, slow: !!last?.slow, ...(when(last?.until) > Date.now() ? { until: last.until } : {}) } };
      if (s.zoom) { s.zoom.items = []; s.zoom.sound = []; s.zoom.chats = []; }
    },
  },

  bank: {
    async understand(ctx, job, s) {
      const { store, ai } = ctx; const count = new Map();
      for (const b of rows(store.db, 'bank')) for (const r of list(b.rows)) { const q = redact(squash(r.q)); if (q.length > 3) count.set(q, (count.get(q) || 0) + (r.n || 1)); }
      const lines = [...count].sort((a, b) => b[1] - a[1]).slice(0, ai.claude ? 3000 : 700).map(([q, n]) => `${n > 1 ? `(${n}x) ` : ''}${clip(q.replace(/\n/g, ' '), 180)}`);
      if (!lines.length) return;
      const parts = await ai.over(lines, (g) => ai.json({ system: P.BANK_SYSTEM, prompt: P.bankPrompt({ text: g.join('\n') }), shape: P.BANK_SHAPE, maxOut: 1900 }));
      const themes = [];
      for (const t of parts.flatMap((p) => list(p.themes))) {
        const twin = themes.find((x) => likeness(x.theme, t.theme) > 0.5);
        if (twin) { twin.count += t.count | 0; twin.examples = [...new Set([...twin.examples, ...list(t.examples)])].slice(0, 4); } else themes.push({ id: newId(6), theme: clip(t.theme, 90), count: Math.max(1, t.count | 0), examples: list(t.examples).map((x) => clip(x, 180)).slice(0, 4), why: clip(t.why || '', 200) });
      }
      themes.sort((a, b) => b.count - a.count);
      await store.put('pattern', 'all', { made_at: nowIso(), ai: ai.name, total: [...count.values()].reduce((a, b) => a + b, 0), themes: themes.slice(0, 24) });
      s.report = [{ title: `${themes.length} patterns` }];
    },
  },

  // a slower, deeper answer: Claude reads the whole campaign, not just the best notes
  ask: {
    async understand(ctx, job, s) {
      const { store, ai } = ctx; const { db } = store;
      const finder = new Finder(notesOf(db));
      const lean = Object.fromEntries(rows(db, 'campaign').map((c) => [c.id, campaignState(c, db) === 'ended' ? -0.25 : 0.3]));
      const notes = finder.pick(job.q, { campaign: job.campaign, lean, ...(ai.claude ? { budget: 40000, max: 320, whole: true } : {}) });
      const lang = job.lang || detectLang(job.q);
      const message = redact(clip(job.q, 2500));
      const r = await ai.json({ system: P.askSystem(lang), prompt: P.askPrompt({ message, notes: notes.map((n, i) => noteLine(n, i + 1, db)).join('\n'), now: `${showDate(Date.now(), { year: true })}, ${showTime(Date.now())} IST` }), shape: P.ASK_SHAPE, maxOut: 1100 });
      const out = settle(r, notes, message, { lang, db }); const used = [...new Set([...out.reply.flatMap((x) => x.s), ...out.links.slice(0, 8)])];
      s.result = { ...out, lang, notes: Object.fromEntries(used.map((n) => [n, { ...notes[n - 1], n: undefined, hint: undefined }])) };
    },
  },

  // Admin → "Check the connections"
  check: {
    async collect(ctx) {
      const out = { zoom: zoomReady() ? null : { ok: false, message: 'Not connected' } };
      if (!out.zoom) { try { const r = await collectZoom({ ...ctx, log: () => {} }, { days: 30, count: true }); out.zoom = { ok: true, message: `${r.accounts} ${r.accounts === 1 ? 'account' : 'accounts'}, ${r.webinars} webinar recordings in the last 30 days` }; } catch (e) { out.zoom = { ok: false, ...problem(e) }; } }
      return { check: out };
    },
    async understand(ctx, job, s) {
      const ask = { system: 'You check that a connection works. Return JSON only.', prompt: 'Return {"ok":true}', shape: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, maxOut: 200 };
      const { Ai } = await import('./ai.mjs');
      for (const engine of ['claude', 'groq']) {
        const a = new Ai({ engine: engine === 'groq' ? 'groq' : 'auto', model: ctx.store.settings.ai?.claude_model });
        if (engine === 'claude') a.groq = false;
        if (!(engine === 'claude' ? a.claude : a.groq)) { s.check[engine] = { ok: false, message: 'Not connected' }; continue; }
        try { await a.json(ask); s.check[engine] = { ok: true, message: 'Answers' }; } catch (e) { s.check[engine] = { ok: false, ...problem(e) }; }
      }
      s.result = s.check; s.report = [];
    },
  },
};
