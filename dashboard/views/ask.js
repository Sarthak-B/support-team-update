// Ask: paste what the customer wrote, get a reply you can trust.
import { h, icon, raw, when as show, toast, copyText } from '../lib/dom.js';
import { desk, finder, newIdSafe, save, sendJob, stamp, tab, jobFor } from '../lib/desk.js';
import { answer, asEmail, plain, suggestions, note, makeAnswer, usedIn } from '../lib/answer.js';
import { linkOf, replyLinks, withLink } from '../../core/reply.mjs';
import { bareLink } from '../../core/links.mjs';
import { wantsLink } from '../../core/search.mjs';
import { LANG_NAME, clip, detectLang, squash } from '../../core/text.mjs';
import { redact } from '../../core/captions.mjs';
import { ORIGIN, sessionState, byStart, when, sessionEnd } from '../../core/records.mjs';
import { campaignOptions, campaignName, copyBtn, dayTime, linkRow, list, marks, notSaved, origin, pick, plural, progress, seniors, sheet, source, sourceOfNote, until, ago } from './parts.js';

export const S = { message: '', campaign: '', lang: '', status: 'idle', result: null, open: -1, near: [], error: null, steps: {}, rated: '', deep: '', recent: tab.get('recent') || [] };
let stop = null;

function strip() {
  const now = Date.now();
  const next = pick('session', (s) => ['live', 'upcoming'].includes(sessionState(s, now))).sort(byStart)[0];
  const past = pick('session', (s) => s.replay_url && sessionState(s, now) === 'done').sort((a, b) => sessionEnd(b) - sessionEnd(a))[0];
  if (!next && !past) return '';
  return h`<div class="now">
    ${show(next, () => h`<div>${icon('calendar')}<p><b>${next.title}</b><span>${sessionState(next, now) === 'live' ? 'Live now' : `${dayTime(next)}, ${until(next.start)}`}</span></p>${show(next.join_url || next.page_url, () => copyBtn(next.join_url || next.page_url, next.join_url ? 'Join link' : 'Page link', 'Link copied'))}</div>`)}
    ${show(past, () => h`<div>${icon('play')}<p><b>${past.title}</b><span>Latest replay, ${dayTime(past)}</span></p>${copyBtn(past.replay_url, 'Replay link', 'Replay link copied')}</div>`)}
  </div>`;
}

const nearList = () => show(S.near.length, () => h`<div class="near"><span class="label">Already answered</span>${S.near.map((r, i) => h`<button type="button" data-do="use-ready" data-i="${i}"><b>${clip(String(r.note.title).split(' / ')[0], 110)}</b><span class="soft small">${clip(r.note.text, 170)}</span>${origin(r.note.origin)}</button>`)}</div>`);

const FOUND = { yes: ['check', 'The notes cover this'], partly: ['warn', 'Only part of this is covered'], no: ['warn', 'The desk doesn’t know this yet'], ready: ['check', 'Already answered'] };
function sentences(r) {
  return r.reply.map((x, i) => {
    const o = x.s.map((n) => r.notes[n]).filter(Boolean)[0]?.origin;
    return raw(`${i ? ' ' : ''}${o ? h`<button type="button" class="s o-${o} ${x.odd ? 'odd' : ''}" style="--n:${i}" data-do="trace" data-i="${i}" aria-expanded="${S.open === i}">${x.t}</button>` : h`<span class="s plain ${x.odd ? 'odd' : ''}" style="--n:${i}">${x.t}</span>`}`);
  });
}
// The links they may mean. The one in the reply comes first, so it can be opened and checked before it is sent.
function linkPart(r) {
  const inside = replyLinks(r.reply); const here = new Map();
  for (const [i, n] of Object.entries(r.notes)) { const k = bareLink(linkOf(n)); if (inside.has(k) && (!here.has(k) || n.type === 'link')) here.set(k, [i, n]); }
  const sure = r.found === 'yes'; const rest = list(r.links).map((i) => [i, r.notes[i]]).filter(([, n]) => n && !inside.has(bareLink(linkOf(n))));
  if (!rest.length && (sure || !here.size)) return '';
  return h`<div class="part"><h3>${sure ? 'Other links they may mean' : rest.length ? 'Links it could be' : 'Open it before you send it'}</h3>
    <ul class="links">${[...here.values()].filter(() => !sure).map(([, n]) => linkRow(n, h`<span class="pill on">In the reply</span>`))}${rest.map(([i, n]) => linkRow(n, '', h`<button type="button" class="btn sm" data-do="use-link" data-i="${i}">${icon('check')}Use this one</button>`))}</ul>
    <button type="button" class="btn sm quiet" data-do="all-links" style="margin-top:8px">${icon('search')}See every link</button></div>`;
}
const stateOf = (r) => {
  if (r.picked) return ['check', 'You chose this link', 'yes'];
  if (r.found !== 'yes' && list(r.links).length && wantsLink(r.message)) return replyLinks(r.reply).size ? ['warn', 'This is probably the link', 'partly'] : ['warn', 'It could be one of these links', 'partly'];
  return [...(FOUND[r.found] || FOUND.partly), r.found];
};
function result(r) {
  const used = [...new Set(r.reply.flatMap((x) => x.s))].map((n) => r.notes[n]).filter(Boolean);
  const shown = S.open >= 0 ? list(r.reply[S.open]?.s).map((n) => r.notes[n]).filter(Boolean) : used;
  const [ic, label, look] = stateOf(r);
  const deep = S.deep && (jobFor(S.deep) || desk.jobs.get(S.deep));
  return h`<div class="line"><span class="state ${look}">${icon(ic)}${label}</span>${show(r.engine === 'Claude', () => h`<span class="pill">Checked by Claude</span>`)}</div>
    ${show(r.reply.length, () => h`<p class="reply ${S.fresh ? 'fresh' : ''}" lang="${r.lang === 'hindi' ? 'hi' : 'en'}">${sentences(r)}</p>
    <div class="acts"><button type="button" class="btn go" data-do="copy-reply">${icon('copy')}Copy reply</button><button type="button" class="btn" data-do="copy-email">${icon('mail')}Copy as email</button>
      <div class="seg" role="group" aria-label="Language of the reply">${['english', 'hinglish', 'hindi'].map((l) => h`<button type="button" data-do="say" data-lang="${l}" aria-pressed="${r.lang === l}">${LANG_NAME[l]}</button>`)}</div></div>`)}
    ${show(r.know.length, () => h`<div class="part"><h3>Before you send</h3><ul class="dots">${r.know.map((k) => h`<li>${k}</li>`)}</ul></div>`)}
    ${linkPart(r)}
    ${show(r.ask || (r.found === 'no' && !list(r.links).length), () => h`<div class="askup"><h3>Needs a senior</h3><p>${r.ask || clip(r.message, 220)}</p><div class="acts" style="margin:0"><button type="button" class="btn" data-do="ask-senior">${icon('questions')}Ask a senior</button></div></div>`)}
    ${show(shown.length, () => h`<div class="part"><h3>${S.open >= 0 ? 'The exact words behind this line' : 'Where this comes from'}</h3><ul style="display:grid;gap:10px">${shown.map((n) => source(sourceOfNote(n)))}</ul></div>`)}
    ${show(deep && ['starting', 'queued', 'running'].includes(deep.status), () => h`<div class="part">${progress(deep)}</div>`)}
    ${show(r.reply.length, () => h`<div class="part"><div class="acts" style="margin:0">${S.rated === 'kept' ? h`<span class="state">${icon('check')}Saved as a ready answer</span>` : S.rated === 'good'
      ? (r.found === 'ready' ? h`<span class="state">${icon('check')}Noted</span>` : h`<span class="state">${icon('check')}Noted</span><button type="button" class="btn sm" data-do="keep-answer">Save as a ready answer</button>`)
      : h`<button type="button" class="btn sm" data-do="worked">${icon('check')}It worked</button><button type="button" class="btn sm" data-do="not-right">${icon('edit')}Not right</button>`}
      ${show(desk.bundle?.claude && r.engine !== 'Claude' && !deep, () => h`<button type="button" class="btn sm quiet" data-do="deep">${icon('agent')}Check deeper with Claude</button>`)}</div></div>`)}`;
}
function ours() {
  if (S.status === 'thinking') return h`<span class="state">${raw('<span class="spin"></span>')}${S.steps.again ? 'Looking again with other words' : S.steps.notes ? `Writing from ${plural(S.steps.notes, 'note')}` : 'Looking through the notes'}</span><div class="think part" style="border:0"><i style="width:94%"></i><i style="width:82%"></i><i style="width:58%"></i></div>`;
  if (S.status === 'error') return h`<span class="state no">${icon('warn')}${S.error.title}</span><p class="soft" style="margin-top:8px">${S.error.text}</p>${show(S.error.links?.length, () => h`<div class="part"><h3>Links it could be</h3><ul class="links">${S.error.links.map((n) => linkRow(n))}</ul></div>`)}${show(S.error.notes?.length, () => h`<div class="part"><h3>What the desk found</h3><ul style="display:grid;gap:10px">${S.error.notes.map((n) => source(sourceOfNote(n)))}</ul></div>`)}<div class="acts"><button type="button" class="btn" data-do="reply">Try again</button>${show(desk.bundle?.claude, () => h`<button type="button" class="btn" data-do="deep">${icon('agent')}Ask Claude instead</button>`)}</div>`;
  if (S.status === 'deep') return h`${progress(desk.jobs.get(S.deep))}<p class="soft" style="margin-top:12px">Claude reads the whole campaign, so this takes a minute or two. You can keep working.</p>`;
  if (S.result) return result(S.result);
  return h`<h2>The reply appears here</h2><p class="soft" style="margin-top:8px;max-width:52ch">Every line is underlined to show where it comes from. Tap a line to see the exact words.</p><ul class="legend">${[['page', 'A FlexiFunnels page says it'], ['live', 'Sir said it in a session, maybe only there'], ['senior', 'Arman sir, Saurabh sir or marketing confirmed it'], ['policy', 'Terms, refunds and help articles']].map(([o, t]) => h`<li>${origin(o)}<span class="soft">${t}</span></li>`)}</ul>${show(desk.ready && !pick('campaign', (c) => !c.hidden).length, () => h`<div class="askup"><h3>Nothing to answer from yet</h3><p>Start with the campaign that’s running now. Its page link is enough.</p><div class="acts" style="margin:0"><button type="button" class="btn" data-do="new-campaign">${icon('plus')}Add a campaign</button></div></div>`)}`;
}

export function view() {
  return h`<div class="head"><h1>What did the customer ask?</h1></div>${strip()}
  <div class="bench"><form class="their" data-do="reply"><label class="label" for="msg">Customer’s message</label>
    <textarea id="msg" name="message" data-input="typing" placeholder="Paste their chat or email here, or ask for a link">${S.message}</textarea>
    <div class="two"><label class="field"><span>About</span><select id="about" data-change="about">${campaignOptions(S.campaign, 'Any campaign')}</select></label>
      <label class="field"><span>Reply in</span><select id="lang" data-change="lang"><option value="">Their language</option>${Object.entries(LANG_NAME).map(([k, v]) => h`<option value="${k}" ${raw(S.lang === k ? 'selected' : '')}>${v}</option>`)}</select></label></div>
    <div class="go-row"><button class="btn go" ${raw(S.status === 'thinking' ? 'disabled' : '')}>Get reply</button><span class="hint">Ctrl or ⌘ + Enter</span>${show(S.message, () => h`<button type="button" class="btn quiet sm" data-do="clear-ask" style="margin-left:auto">Clear</button>`)}</div>
    <div id="near">${nearList()}</div></form>
    <section class="ours" aria-live="polite" aria-label="Reply">${show(S.status !== 'idle', () => h`<h2 class="sr">Reply</h2>`)}${ours()}</section></div>
  ${show(S.recent.length, () => h`<section class="sect"><header><h2>Asked just now</h2></header><ul class="rows">${S.recent.slice(0, 6).map((r, i) => h`<li><button type="button" class="row" data-do="reopen" data-i="${i}"><div><b>${clip(r.message, 120)}</b><p class="soft small">${clip(plain(r), 150)}</p></div><span class="soft small">${ago(r.when)}</span></button></li>`)}</ul></section>`)}`;
}

// Every link in one list, for when it's quicker to look than to ask
const A = { find: '' };
function allLinks() {
  const { finder: f, lean } = finder(); const q = squash(A.find).toLowerCase(); const words = q.split(' ').filter(Boolean);
  let all = f.links(q, { lean, max: 5000, everywhere: true });
  if (q) { const hit = new Set(f.find(q, { types: ['link'], limit: 5000 }).filter((r) => r.cover > 0.45).map((r) => bareLink(r.note.link))); all = all.filter((n) => hit.has(bareLink(n.link)) || words.every((w) => `${n.text} ${n.hint}`.toLowerCase().includes(w))); }
  return sheet({ title: 'Every link the desk knows', sub: 'From webinar chats, pages, the calendar and the team’s updates', body: h`<input type="text" id="find-link" placeholder="What is it for, or where was it given?" value="${A.find}" data-input="find-link" autocomplete="off"><p class="soft small" style="margin:10px 0 4px">${plural(all.length, 'link')}${all.length > 80 ? ', the first 80 are shown' : ''}</p><ul class="links">${all.slice(0, 80).map((n) => linkRow(n))}</ul>` });
}

const keepRecent = (r) => { S.recent = [{ ...r, when: new Date().toISOString() }, ...S.recent.filter((x) => x.message !== r.message)].slice(0, 12); tab.set('recent', S.recent); };
// on a phone the reply is below the message, so go there
const reveal = () => { if (window.innerWidth <= 900) { document.activeElement?.blur?.(); document.querySelector('.ours')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } };
async function run(app, more = {}) {
  const message = squash(S.message); const near = () => (wantsLink(message) ? finder().finder.links(message, { campaign: S.campaign, lean: finder().lean, max: 6 }) : []);
  if (message.length < 3) { toast('Paste the customer’s message first', 'bad'); document.getElementById('msg')?.focus(); return; }
  if (!desk.bundle?.groq) { const f = finder(); S.status = 'error'; S.error = { title: 'Groq isn’t connected', text: desk.bundle?.claude ? 'Claude can still answer this, it only takes longer.' : 'The admin can add a free Groq key in Admin. Until then, these notes should help.', links: near(), notes: f.finder.pick(message, { campaign: S.campaign, lean: f.lean, max: 5 }).filter((n) => n.type !== 'link') }; app.draw(); return; }
  stop?.abort(); stop = new AbortController(); const mine = stop; const before = more.only ? S.result : null;
  Object.assign(S, { status: 'thinking', steps: {}, open: -1, error: null, rated: '', deep: '', result: null }); app.draw(); reveal();
  try {
    const r = await answer({ message, campaign: S.campaign, lang: S.lang, signal: mine.signal, onStep: (s) => { Object.assign(S.steps, s); app.draw(); }, ...more });
    if (mine !== stop) return;
    S.result = r; S.status = 'done'; S.fresh = true; keepRecent(r); app.draw(); S.fresh = false; reveal();
    note({ q: message, campaign: S.campaign, found: r.found, engine: r.engine, used: usedIn(r) });
  } catch (e) {
    if (e.kind === 'stopped' || mine !== stop) return;
    const f = finder();
    if (before) { Object.assign(S, { status: 'done', result: before, lang: before.lang }); app.draw(); toast(e.kind === 'limit' ? 'Groq’s free limit is used up for now, so the reply stays as it was.' : e.message, 'bad'); return; }
    S.status = 'error'; S.error = { title: e.kind === 'limit' ? 'Groq’s free limit is used up for now' : 'No reply this time', text: e.kind === 'limit' ? `It opens again in ${e.wait > 90 ? plural(Math.ceil(e.wait / 60), 'minute') : plural(e.wait || 60, 'second')}. Until then, these notes should help.` : e.message, links: near(), notes: f.finder.pick(message, { campaign: S.campaign, lean: f.lean, max: 5 }).filter((n) => n.type !== 'link') };
    app.draw(); reveal();
  }
}

let typing;
export const actions = {
  typing(app, el) { S.message = el.value; clearTimeout(typing); typing = setTimeout(() => { S.near = suggestions(S.message, S.campaign); app.draw(); }, 260); },
  about(app, el) { S.campaign = el.value; S.near = suggestions(S.message, S.campaign); app.draw(); },
  lang(app, el) { S.lang = el.value; },
  reply(app) { S.message = document.getElementById('msg')?.value ?? S.message; run(app); },
  'clear-ask'(app) { stop?.abort(); Object.assign(S, { message: '', near: [], status: 'idle', result: null, open: -1 }); const m = document.getElementById('msg'); if (m) { m.value = ''; m.focus(); } app.draw(); },
  trace(app, el) { S.open = S.open === +el.dataset.i ? -1 : +el.dataset.i; app.draw(); },
  'copy-reply'() { copyText(plain(S.result), 'Reply copied'); },
  'copy-email'() { copyText(asEmail(S.result), 'Email copied'); },
  say(app, el) {
    const r = S.result; const lang = el.dataset.lang;
    if (r.lang === lang) return;
    S.lang = lang; const sel = document.getElementById('lang'); if (sel) sel.value = lang;
    const chosen = r.picked && linkOf(r.notes[r.picked]);
    S.message = r.message; run(app, { lang, only: Object.values(r.notes), was: r, ...(chosen ? { extra: `The teammate has checked it: the right link is ${chosen}. Give this one.` } : {}) });
  },
  'use-link'(app, el) { S.result = withLink(S.result, +el.dataset.i); Object.assign(S, { open: -1, rated: '' }); keepRecent(S.result); note({ q: S.result.message, campaign: S.result.campaign, found: 'picked', used: usedIn(S.result) }); app.draw(); toast('Put in the reply'); document.querySelector('.ours')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); },
  'all-links'(app) { A.find = ''; app.sheet(allLinks); },
  'find-link'(app, el) { A.find = el.value; app.draw(); },
  'use-ready'(app, el) {
    const n = S.near[+el.dataset.i].note;
    S.result = { found: 'ready', reply: [{ t: n.text, s: [1] }], know: list(n.src).some((c) => c.startsWith('h:')) && n.origin !== 'senior' ? ['This comes from what Sir said live.'] : [], ask: '', notes: { 1: n }, lang: detectLang(n.text), engine: '', message: squash(S.message), campaign: n.campaign };
    Object.assign(S, { status: 'done', open: -1, rated: '', deep: '' }); keepRecent(S.result); note({ q: S.message, campaign: n.campaign, found: 'ready', used: usedIn(S.result) }); app.draw(); reveal();
  },
  reopen(app, el) { const r = S.recent[+el.dataset.i]; Object.assign(S, { result: r, status: 'done', message: r.message, open: -1, rated: '', deep: '' }); const m = document.getElementById('msg'); if (m) m.value = r.message; app.draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
  worked(app) { S.rated = 'good'; note({ q: S.result.message, campaign: S.result.campaign, found: S.result.found, ok: true }); app.draw(); },
  async 'keep-answer'(app) {
    const r = S.result; const id = newIdSafe(); const camp = S.campaign || Object.values(r.notes).find((n) => n.campaign)?.campaign || '';
    try { await save('answer', id, makeAnswer(id, { q: redact(clip(r.message, 300)), a: plain(r), campaign: camp })); S.rated = 'kept'; } catch (e) { toast(notSaved(e), 'bad'); }
    app.draw();
  },
  'not-right'(app) {
    const r = S.result;
    app.sheet(sheet({ title: 'What’s the right answer?', sub: 'Everyone gets your answer next time this is asked.', body: h`<form class="form" id="fix" data-do="save-fix"><label class="field"><span>Question</span><textarea name="q" rows="3">${redact(clip(r.message, 400))}</textarea></label><label class="field"><span>Right answer</span><textarea name="a" rows="6" required>${plain(r)}</textarea></label><label class="field"><span>Applies to</span><select name="campaign">${campaignOptions(S.campaign || Object.values(r.notes)[0]?.campaign, 'Every campaign')}</select></label></form>`, foot: h`<button class="btn go" form="fix">Save the right answer</button><button type="button" class="btn" data-do="ask-senior">I’m not sure, ask a senior</button>` }));
  },
  async 'save-fix'(app, el) {
    const f = new FormData(el); const a = squash(f.get('a')); if (!a) return;
    const id = newIdSafe(); app.close();
    try { await save('answer', id, makeAnswer(id, { q: f.get('q'), a: f.get('a'), campaign: f.get('campaign') })); toast('Right answer saved'); note({ q: f.get('q'), campaign: f.get('campaign'), ok: false }); } catch (e) { toast(notSaved(e), 'bad'); }
  },
  'ask-senior'(app, el) {
    const r = S.result; const q = el?.dataset.q || r?.ask || '';
    app.sheet(sheet({ title: 'Ask a senior', sub: 'It waits under Questions until someone answers. The answer then works for everyone.', body: h`<form class="form" id="up" data-do="save-question"><label class="field"><span>Question</span><textarea name="q" rows="3" required placeholder="What do you need to know?">${q}</textarea></label><label class="field"><span>What the customer wrote</span><textarea name="context" rows="3">${redact(clip(r?.message || S.message, 600))}</textarea><small>Phone numbers and emails are removed.</small></label><div class="two"><label class="field"><span>Who should answer</span><select name="to">${seniors().map((s) => h`<option>${s}</option>`)}</select></label><label class="field"><span>About</span><select name="campaign">${campaignOptions(S.campaign || r?.campaign || Object.values(r?.notes || {})[0]?.campaign, 'General')}</select></label></div></form>`, foot: h`<button class="btn go" form="up">Ask</button>` }));
  },
  async 'save-question'(app, el) {
    const f = new FormData(el); const q = squash(f.get('q')); if (!q) return; const id = newIdSafe(); app.close();
    try { await save('question', id, { id, q, context: redact(squash(f.get('context'))), to: f.get('to'), campaign: f.get('campaign') || '', from: 'support', status: 'open', due: new Date(Date.now() + 86400000).toISOString(), ...stamp() }); toast('Asked. You’ll find it under Questions.'); } catch (e) { toast(notSaved(e), 'bad'); }
  },
  async deep(app) {
    const message = squash(S.message);
    try {
      if (!S.result || S.status === 'error') Object.assign(S, { status: 'deep', result: null, error: null });
      S.deep = await sendJob('ask', { q: redact(clip(message, 4000)), campaign: S.campaign, lang: S.lang }, 'Claude is checking this'); app.draw();
      const ref = S.deep;
      const wait = setInterval(() => {
        const j = desk.jobs.get(ref);
        if (S.deep !== ref || !j || ['starting', 'queued', 'running'].includes(j.status)) { if (S.deep !== ref) clearInterval(wait); return; }
        clearInterval(wait); S.deep = '';
        if (j.status === 'done' && j.result) { S.result = { ...j.result, know: list(j.result.know), message, campaign: S.campaign, engine: 'Claude' }; S.status = 'done'; S.open = -1; S.rated = ''; keepRecent(S.result); } else if (!S.result) { S.status = 'error'; S.error = { title: 'Claude couldn’t answer', text: j.error?.message || j.ai_problem?.message || 'Try again in a few minutes.' }; } else toast(j.error?.message || 'Claude couldn’t answer this time', 'bad');
        app.draw();
      }, 1200);
    } catch (e) { S.deep = ''; if (!S.result) { S.status = 'error'; S.error = { title: 'The agent didn’t start', text: e.message }; } else toast(e.message, 'bad'); app.draw(); }
  },
};
export { campaignName, marks, when, ORIGIN };
