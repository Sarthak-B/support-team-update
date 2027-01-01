// Questions: what support can't answer yet. A senior answers once, and the desk knows it from then on.
import { h, icon, raw, when as show, toast, copyText, linkify } from '../lib/dom.js';
import { desk, newIdSafe, save, change, stamp } from '../lib/desk.js';
import { makeAnswer } from '../lib/answer.js';
import { when } from '../../core/records.mjs';
import { clip, squash } from '../../core/text.mjs';
import { ago, campaignName, campaignOptions, copyBtn, empty, notSaved, pick, plural, seniors, sheet } from './parts.js';

const Q = { tab: 'open', to: '' };
const all = () => pick('question', (q) => !desk.db.campaign[q.campaign]?.hidden);
export const openQuestions = () => all().filter((q) => q.status === 'open').sort((a, b) => when(a.due) - when(b.due));
function clockOf(q) {
  const left = when(q.due) - Date.now(); const h24 = Math.round(Math.abs(left) / 3600000);
  const text = left > 0 ? (left < 3600000 ? 'due within the hour' : h24 < 48 ? `due in ${plural(h24, 'hour')}` : `due in ${plural(Math.round(h24 / 24), 'day')}`) : h24 < 1 ? 'due now' : h24 < 48 ? `${plural(h24, 'hour')} late` : `${plural(Math.round(h24 / 24), 'day')} late`;
  const part = Math.min(1, Math.max(0.04, (Date.now() - when(q.at)) / Math.max(3600000, when(q.due) - when(q.at))));
  return h`<span class="line" style="gap:9px"><span class="meter ${left < 0 ? 'late' : ''}"><i style="width:${Math.round(part * 100)}%"></i></span><span class="small ${left < 0 ? 'no' : 'soft'}">${text}</span></span>`;
}
const ask = (q) => h`<li class="qa"><h3>${q.q}</h3>${show(q.why, () => h`<p class="soft">${q.why}</p>`)}${show(q.context && q.context !== q.q, () => h`<p class="soft small">The customer wrote: “${clip(q.context, 260)}”</p>`)}
  <div class="line small soft"><span>For <b style="color:var(--ink)">${q.to}</b></span>${show(campaignName(q.campaign), () => h`<span>${clip(campaignName(q.campaign), 44)}</span>`)}<span>${q.from === 'agent' ? 'Spotted by the agent' : `Asked by ${q.by}`} ${ago(q.at)}</span>${clockOf(q)}</div>
  <div class="acts" style="margin-top:4px"><button type="button" class="btn go sm" data-do="answer-question" data-id="${q.id}">Answer</button><button type="button" class="btn sm quiet" data-do="drop-question" data-id="${q.id}">Not needed</button></div></li>`;
const done = (q) => { const a = desk.db.answer[q.answer_id]; return h`<li class="qa"><h3>${q.q}</h3><div class="ans">${linkify(a?.a || q.answer || '')}</div><div class="line small soft"><span>Answered by <b style="color:var(--ink)">${q.answered_by}</b> ${ago(q.answered_at)}</span>${show(campaignName(q.campaign), () => h`<span>${clip(campaignName(q.campaign), 44)}</span>`)}${copyBtn(a?.a || q.answer || '', 'Copy answer', 'Answer copied', 'sm quiet')}<button type="button" class="btn sm quiet" data-do="edit-answer" data-id="${q.answer_id}">Edit</button></div></li>`; };
const own = (a) => h`<li class="qa"><h3>${clip(a.q, 240)}</h3><div class="ans">${linkify(a.a)}</div><div class="line small soft"><span>Saved by <b style="color:var(--ink)">${a.by}</b> ${ago(a.at)}</span>${show(campaignName(a.campaign), () => h`<span>${clip(campaignName(a.campaign), 44)}</span>`)}${copyBtn(a.a, 'Copy answer', 'Answer copied', 'sm quiet')}<button type="button" class="btn sm quiet" data-do="edit-answer" data-id="${a.id}">Edit</button></div></li>`;

export function view() {
  const open = openQuestions(); const mine = open.filter((q) => !Q.to || q.to === Q.to);
  const answered = all().filter((q) => q.status === 'answered').sort((a, b) => when(b.answered_at) - when(a.answered_at));
  const ids = new Set(answered.map((q) => q.answer_id)); const saved = pick('answer', (a) => !ids.has(a.id)).sort((a, b) => when(b.at) - when(a.at));
  const people = [...new Set([...seniors(), ...open.map((q) => q.to)])].filter((p) => open.some((q) => q.to === p));
  return h`<div class="head"><div><h1>Questions</h1><p>What support couldn’t answer, and what the agent thinks customers will ask that nobody has covered. Answer once and the whole team has it.</p></div><div class="acts">${show(mine.length, () => h`<button type="button" class="btn" data-do="copy-questions">${icon('copy')}Copy the list for WhatsApp</button>`)}<button type="button" class="btn go" data-do="new-answer">${icon('plus')}Add an answer</button></div></div>
  <div class="line" style="margin-bottom:16px"><div class="seg" role="group">${[['open', `Waiting${open.length ? ` ${open.length}` : ''}`], ['done', `Answered${answered.length + saved.length ? ` ${answered.length + saved.length}` : ''}`]].map(([k, t]) => h`<button type="button" data-do="q-tab" data-tab="${k}" aria-pressed="${Q.tab === k}">${t}</button>`)}</div>
    ${show(Q.tab === 'open' && people.length > 1, () => h`<div class="seg" role="group">${['', ...people].map((p) => h`<button type="button" data-do="q-to" data-to="${p}" aria-pressed="${Q.to === p}">${p || 'Everyone'}</button>`)}</div>`)}</div>
  <h2 class="sr">${Q.tab === 'open' ? 'Waiting' : 'Answered'}</h2>${Q.tab === 'open' ? (mine.length ? h`<ul>${mine.map(ask)}</ul>` : empty('Nothing is waiting', 'When the desk doesn’t know something, support sends it here and a senior answers.')) : answered.length + saved.length ? h`<ul>${answered.map(done)}${saved.map(own)}</ul>` : empty('No answers yet', 'Answers from seniors and right answers saved by support collect here.')}`;
}
const answerForm = ({ title, sub, q = '', a = '', campaign = '', id = '', answer = '', foot }) => sheet({ title, sub, body: h`<form class="form" id="ans" data-do="save-answer" data-id="${id}" data-answer="${answer}"><label class="field"><span>Question</span><textarea name="q" rows="2" required>${q}</textarea></label><label class="field"><span>Answer</span><textarea name="a" rows="7" required placeholder="Say who it applies to, until when, and what isn’t included">${a}</textarea><small>Write it in any language. The desk puts it in the customer’s words.</small></label><label class="field"><span>Applies to</span><select name="campaign">${campaignOptions(campaign, 'Every campaign')}</select></label></form>`, foot });

export const actions = {
  'q-tab'(app, el) { Q.tab = el.dataset.tab; app.draw(); }, 'q-to'(app, el) { Q.to = el.dataset.to; app.draw(); },
  'answer-question'(app, el) { const q = desk.db.question[el.dataset.id]; app.sheet(answerForm({ title: 'Answer for the team', sub: q.why || '', q: q.q, campaign: q.campaign, id: q.id, foot: h`<button class="btn go" form="ans">Save answer</button>` })); },
  'new-answer'(app) { app.sheet(answerForm({ title: 'Add an answer', sub: 'For something customers ask often.', foot: h`<button class="btn go" form="ans">Save answer</button>` })); },
  'edit-answer'(app, el) { const a = desk.db.answer[el.dataset.id]; if (!a) return; app.sheet(answerForm({ title: 'Edit answer', q: a.q, a: a.a, campaign: a.campaign, answer: a.id, foot: h`<button class="btn go" form="ans">Save changes</button><button type="button" class="btn quiet bad" data-do="drop-answer" data-id="${a.id}">${icon('trash')}Remove</button>` })); },
  async 'save-answer'(app, el) {
    const f = Object.fromEntries(new FormData(el)); if (!squash(f.a)) return; const q = desk.db.question[el.dataset.id]; const id = el.dataset.answer || newIdSafe(); app.close();
    try {
      await save('answer', id, { ...desk.db.answer[id], ...makeAnswer(id, { q: f.q, a: f.a, campaign: f.campaign, also: q && q.q !== squash(f.q) ? [q.q] : desk.db.answer[id]?.also || [], from_question: q?.id || desk.db.answer[id]?.from_question || '' }) });
      if (q) await change('question', q.id, (x) => ({ ...x, status: 'answered', answer: f.a.trim(), answer_id: id, answered_by: desk.me.name, answered_at: new Date().toISOString() }));
      toast('Saved. The whole team has this answer now.');
    } catch (e) { toast(notSaved(e), 'bad'); }
  },
  async 'drop-question'(app, el) { if (!app.sure(el, 'Close it?')) return; try { await change('question', el.dataset.id, (q) => ({ ...q, status: 'closed', ...stamp() })); toast('Closed'); } catch (e) { toast(notSaved(e), 'bad'); } },
  async 'drop-answer'(app, el) { if (!app.sure(el, 'Remove for everyone?')) return; app.close(); try { await app.remove('answer', el.dataset.id); toast('Removed'); } catch (e) { toast(notSaved(e), 'bad'); } },
  'copy-questions'() {
    const qs = openQuestions().filter((q) => !Q.to || q.to === Q.to); const by = new Map(); qs.forEach((q) => by.set(q.to, [...(by.get(q.to) || []), q]));
    copyText(`*Support needs ${plural(qs.length, 'answer')}*\n${[...by].map(([to, l]) => `\n*For ${to}*\n${l.map((q, i) => `${i + 1}. ${q.q}${campaignName(q.campaign) ? ` _(${campaignName(q.campaign)})_` : ''}`).join('\n')}`).join('\n')}\n\nReply here with the number and the answer 🙏`, 'List copied. Paste it in WhatsApp.');
  },
};
export { raw };
