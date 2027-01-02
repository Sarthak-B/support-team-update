// Finds the notes that answer a question. Everything happens in the browser, so it is instant and free.
import { keys, likeness, toLatin, tokensOf, topics } from './text.mjs';
import { bareLink } from './links.mjs';
import { DAY, when } from './records.mjs';

const TYPE_BOOST = { answer: 1.7, update: 1.45, ready: 1.3, fact: 1.25, change: 1.2, heard: 1.15, calendar: 1.1, note: 1.15, pagefact: 1.05, hostchat: 1, link: 1.05, pagetext: 0.85, script: 0.8, digest: 0.6 };

// "kal ka session": yesterday's or tomorrow's. Days counted from today.
const DAYS = { aaj: [0], today: [0], tonight: [0], kal: [-1, 1], tomorrow: [1], yesterday: [-1], parso: [-2, 2], parson: [-2, 2] };
const daysIn = (q) => new Set((toLatin(q).toLowerCase().match(/[a-z]+/g) || []).flatMap((w) => DAYS[w] || []));
// "kal ke webinar mein kya bataya?" asks about a whole session
const SESSION = /\b(webinar|session|class|workshop|training|live|meeting|event|masterclass)s?\b/g;
const TOLD = /\b(summary|recap|highlights?|batay[aie]|bataaya|bol[aie]|kah[aie]|sikhay[aie]|samjhay[aie]|discuss\w*|cover\w*|told|said|say|taught|announce\w*|happen\w*|hua|miss(ed)?)\b/g;
const WHAT = /\b(kya|what|kuch|anything|everything|summary|recap|highlights?)\b/g;
const LAST = /\b(last|latest|recent|pichl[aei]|previous|purana)\b/g;
// "koi naya offer hai?" asks for the latest
const LATELY = /\b(new|nay[aie]|latest|updates?|recent|recently|changed?|badla|badal\w*)\b/;
const has = (re, q) => q.search(re) >= 0;
// "AI tool ka link bhej dijiye", "where do I download the template?": they want to be sent somewhere
const LINK = /\b(links?|lnk|urls?)\b/;
const PLACE = /\b(tools?|gpts?|prompts?|templates?|forms?|sheets?|files?|pdfs?|pages?|site|website|drive|notion|group|channel|extension|app|kit|replay|recording|checkout|download|register|registration|join)\b/;
const WHERE = /\b(where|kaha|kahan|kidhar|send|share|give|bhej\w*|dijiye|dijiyega|dedo|de do|dena|dedijiye|open|khul\w*|download|(nahin?|nhi|nai) mil\w*|not (get|got|received|found)|didn'?t (get|receive|find))\b/;
// the asking itself, and where they saw it, say nothing about what the link is for
const AROUND = /\b(links?|lnk|urls?|give|gave|given|send|sent|shared?|bhej\w*|dijiye\w*|dijie\w*|de|do|dedo|dena|chahiye|chaiye|mil[aei]\w*|zoom|chat|webinar|ct ?vtt|vtt|captions?|transcript|recorded|files?|pages?|posted?|put|where|kahan?|kidhar|find|found|please|customer|asking|wants?|need)\b/g;
const IN_CHAT = /\b(chat|zoom|webinar|session|class|live|ct ?vtt|vtt|captions?|diya|bheja|bataya)\b/; // they say it was given in a session
const whatFor = (query) => { const q = toLatin(query).toLowerCase().replace(/https?:\S+/g, ' ').replace(AROUND, ' '); return topics(q).size ? q : query; };
export const wantsLink = (query) => { const q = toLatin(query).toLowerCase(); return LINK.test(q) || (PLACE.test(q) && WHERE.test(q)); };

// The words of a note, kept from one look to the next: when something new comes in, only that has to be read
const read = new Map();
function wordsOf(n) {
  const id = `${n.title || ''}\n${n.text}\n${n.quote || ''}\n${n.hint || ''}`; let tf = read.get(id); if (tf) return tf;
  tf = new Map();
  for (const [k, w] of keys(n.title || '')) tf.set(k, (tf.get(k) || 0) + w * 1.6);
  for (const [k, w] of keys(n.text)) tf.set(k, (tf.get(k) || 0) + w);
  if (n.quote) for (const [k, w] of keys(n.quote)) tf.set(k, (tf.get(k) || 0) + w * 0.7);
  if (n.hint) for (const [k, w] of keys(n.hint)) tf.set(k, (tf.get(k) || 0) + w * 0.6); // words that lead to it but aren't shown
  if (read.size > 60000) read.clear();
  read.set(id, tf); return tf;
}

export class Finder {
  constructor(notes, { now = Date.now() } = {}) {
    this.notes = notes; this.now = now; this.about = new Map();
    this.post = new Map();
    this.len = new Float32Array(notes.length);
    let total = 0;
    notes.forEach((n, i) => {
      const tf = wordsOf(n);
      let len = 0;
      for (const [k, v] of tf) {
        len += v;
        let p = this.post.get(k);
        if (!p) this.post.set(k, (p = []));
        p.push(i, v);
      }
      this.len[i] = len; total += len;
    });
    this.avg = total / Math.max(1, notes.length);
  }

  age(n) { return Math.max(0, (this.now - when(n.when)) / DAY); }
  topicsOf(n) { let t = this.about.get(n); if (!t) this.about.set(n, (t = topics(n.text))); return t; }
  // do two notes speak of the same thing? Words that are everywhere don't count.
  touches(a, b) { let shared = 0; const own = this.topicsOf(a); for (const k of own) if (this.topicsOf(b).has(k) && this.rarity(k) > 0.35) shared++; return shared >= 2 || (shared > 0 && shared / own.size >= 0.5); }

  rarity(k) { const df = (this.post.get(k)?.length || 0) / 2; return Math.log(1 + (this.notes.length - df + 0.5) / (df + 0.5)); }

  // campaign: only this campaign and general notes. lean: campaigns to prefer when nothing is chosen.
  find(query, { campaign = '', lean = {}, limit = 40, types } = {}) {
    const q = new Map();
    for (const [k, w] of keys(query)) q.set(k, Math.max(w, q.get(k) || 0));
    const days = daysIn(query);
    const score = new Map();
    const hit = new Map();
    let max = 0;
    for (const [k, qw] of q) {
      const p = this.post.get(k);
      const idf = this.rarity(k);
      if (k[0] !== '~') max += qw * idf;
      if (!p) continue;
      for (let j = 0; j < p.length; j += 2) {
        const i = p[j]; const tf = p[j + 1];
        score.set(i, (score.get(i) || 0) + qw * idf * ((tf * 2.2) / (tf + 1.2 * (0.35 + 0.65 * (this.len[i] / this.avg)))));
        if (k[0] !== '~') hit.set(i, (hit.get(i) || 0) + qw);
      }
    }
    const out = [];
    for (const [i, s] of score) {
      const n = this.notes[i];
      if (campaign && n.campaign && n.campaign !== campaign) continue;
      if (types && !types.includes(n.type)) continue;
      let v = s * (TYPE_BOOST[n.type] || 1);
      if (campaign && n.campaign === campaign) v *= 1.25;
      else if (!campaign && n.campaign) v *= 1 + (lean[n.campaign] || 0);
      if (n.origin === 'live' && n.when) v *= (0.9 + 0.3 / (1 + this.age(n) / 7)) / (1 + 0.22 * Math.min(6, n.turn || 0)); // the newest session first when two say the same
      if (n.near != null) v *= (0.75 + 0.6 * n.near) * (days.has(n.days) ? (n.days > 0 ? 1.7 : 1.5) : 1); // this week's session before last month's
      out.push({ note: n, score: v, cover: (hit.get(i) || 0) / Math.max(1e-6, [...q].reduce((t, [k, w]) => t + (k[0] !== '~' ? w : 0), 0)) });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit);
  }

  // Answers that are ready to send: the team's own, and the ones prepared for the campaign.
  // One that is older than an update about the same thing isn't ready any more.
  ready(query, opts = {}) {
    this.later ||= this.notes.filter((n) => ['update', 'change', 'answer'].includes(n.type) && when(n.when));
    const old = (r) => this.later.some((n) => n !== r && when(n.when) > when(r.made || r.when) && (!n.campaign || !r.campaign || n.campaign === r.campaign) && (n.type !== 'answer' || likeness(n.title, r.title) > 0.5) && this.touches(n, { ...r, text: `${r.title} ${r.text}` }));
    return this.find(query, { ...opts, types: ['answer', 'ready'], limit: 12 })
      .filter((r) => !old(r.note))
      .map((r) => ({ ...r, like: Math.max(...String(r.note.title).split(' / ').map((t) => likeness(query, t))) }))
      .filter((r) => r.like >= 0.34)
      .sort((a, b) => b.like * (b.note.type === 'answer' ? 1.25 : 1) - a.like * (a.note.type === 'answer' ? 1.25 : 1))
      .slice(0, 4);
  }

  // What belongs to the best notes: the link the team posted for it, and anything they corrected later.
  // Nobody asks for these by name, so they would be missed.
  beside(lead, campaign) {
    this.extras ||= this.notes.filter((n) => ['hostchat', 'link', 'update', 'change', 'answer'].includes(n.type)).map((n) => ({ n, own: topics(n.text) }));
    const topic = new Set();
    for (const n of lead) if (n.type !== 'calendar') for (const k of topics(n.text)) if (this.rarity(k) > 0.35) topic.add(k);
    const out = [];
    for (const { n, own } of this.extras) {
      if (n.campaign && n.campaign !== campaign) continue;
      let shared = 0; let v = 0; own.forEach((k) => { if (topic.has(k)) { shared++; v += this.rarity(k); } });
      if (shared >= 2 || (shared && shared / own.size >= 0.5)) out.push({ n, v: v / Math.sqrt(own.size) });
    }
    return out.sort((a, b) => b.v - a.v).slice(0, 3).map((x) => x.n);
  }

  // What is new, whatever the question is about: the team's updates of the last two weeks, and pages that changed.
  // Nobody asks for these by name ("the session moved to 9 PM" when the question is "link kab aayega?").
  // `campaign` is the one that was chosen, `likely` the one the best notes belong to.
  news({ campaign = '', likely = '', lean = {}, max = 3 } = {}) {
    const mine = (n) => !n.campaign || (campaign ? n.campaign === campaign : n.campaign === likely || lean[n.campaign] > 0);
    const far = (n) => (n.campaign && n.campaign !== (campaign || likely) ? 2 : 0) + (n.type === 'change' ? 1 : 0);
    return this.notes.filter((n) => mine(n) && ((n.type === 'update' && this.age(n) < 14) || (n.type === 'change' && n.campaign && this.age(n) < 7)))
      .sort((a, b) => far(a) - far(b) || when(b.when) - when(a.when)).slice(0, max);
  }

  // Whole sessions, when that is what someone asks about: of the day they name, or else the latest ones
  recap(query, campaign = '') {
    const q = toLatin(query).toLowerCase();
    if (![SESSION, WHAT, TOLD].every((re) => has(re, q))) return [];
    let all = this.notes.filter((n) => n.type === 'digest' && (!campaign || !n.campaign || n.campaign === campaign)).sort((a, b) => when(b.when) - when(a.when));
    const days = daysIn(query); const that = all.filter((n) => days.has(n.days)); if (that.length) all = that;
    // what is left of the question once the asking itself is taken out: the session's name, or one thing he said
    const words = [...topics([SESSION, TOLD, WHAT, LAST].reduce((t, re) => t.replace(re, ' '), q))].filter((k) => this.post.has(k));
    const named = (n) => { const t = topics(n.title); return words.filter((k) => t.has(k)).length; };
    if (words.some((k) => !all.some((n) => topics(n.title).has(k))) && !that.length) return []; // one thing he said: the points answer that
    const most = Math.max(0, ...all.map(named)); if (most) all = all.filter((n) => named(n) === most);
    return all.slice(0, has(LAST, q) ? 1 : 2);
  }

  // The links it could be, best first. People rarely use a link's own name ("the AI tool from day 2"), so when few match,
  // the newest ones follow: the AI can tell from what each opens.
  // least: how close a link's words have to come to those of the best one, 0 to 1
  links(query, { campaign = '', lean = {}, max = 10, skip = new Set(), everywhere = false, least = 0 } = {}) {
    const score = new Map(this.find(/https?:\/\//.test(query) ? query : whatFor(query), { campaign: everywhere ? '' : campaign, lean, limit: 500, types: ['link'] }).map((r) => [r.note, r.score])); const top = Math.max(1e-6, ...score.values());
    const out = new Map(); const inChat = IN_CHAT.test(toLatin(query).toLowerCase());
    for (const n of this.notes) {
      if (n.type !== 'link' || skip.has(n.key) || (!everywhere && campaign && n.campaign && n.campaign !== campaign)) continue;
      if ((score.get(n) || 0) / top < least) continue;
      const v = (score.get(n) || 0) / top + (when(n.when) ? 0.2 / (1 + this.age(n) / 10) : 0) + (n.from === 'team' || n.from === 'chat' ? 0.08 : 0) + (inChat && n.places ? 0.3 : 0) - (n.small ? 0.2 : 0) - (n.loose ? 0.3 : 0) - (n.gone ? 0.3 : 0) + (!campaign && n.campaign ? (lean[n.campaign] || 0) * 0.3 : 0);
      const k = bareLink(n.link); if (!(out.get(k)?.v >= v)) out.set(k, { n, v });
    }
    return [...out.values()].sort((a, b) => b.v - a.v).slice(0, max).map((x) => x.n);
  }

  // The handful of notes an AI needs: best first, from different places, within a size limit.
  // whole: for an AI that can read everything, so what is known about the campaign follows, matching or not.
  // keep: notes from a first look that were useful. skip: the ones that weren't, so a second look brings others.
  pick(query, { budget = 2300, max = 14, whole = false, keep = [], skip = new Set(), everywhere = false, ...opts } = {}) {
    const found = this.find(query, { ...opts, limit: whole ? 600 : 60 }); const linky = !whole && wantsLink(query);
    const out = []; const per = {}; const seen = new Set(); const told = {};
    let used = 0;
    const take = (n) => {
      if (out.length >= max || out.includes(n) || skip.has(n.key)) return;
      const sig = n.type === 'link' ? bareLink(n.link) : n.text.slice(0, 90).toLowerCase();
      const from = n.type === 'heard' ? '' : n.src?.[0]; // the same point, told again in another part of the brief
      if (seen.has(sig) || (!whole && from && told[from] >= 2)) return;
      if (!whole && n.type === 'heard' && out.some((o) => o.type === 'heard' && o.session !== n.session && likeness(o.text, n.text) > 0.72)) return; // said in every session: once is enough
      const cost = Math.min(190, tokensOf(n.text) + (n.type === 'link' ? 42 : 24));
      if (used + cost > budget) return;
      out.push(n); seen.add(sig); used += cost; if (from) told[from] = (told[from] || 0) + 1;
    };
    keep.forEach(take); if (linky) budget -= 1250; // room for the links: a dozen or more, and the rest in a second look
    this.recap(query, opts.campaign).forEach(take);
    const top = found[0]?.score || 0;
    for (const r of found) {
      if (r.score < top * (whole ? 0.05 : 0.16)) break;
      if (r.note.type === 'digest' && per.digest && !whole) continue;
      const g = r.note.type === 'link' ? 'link' : r.note.origin + (r.note.type === 'script' ? 's' : '');
      if (!whole && (per[g] || 0) >= (g === 'lives' ? 4 : g === 'link' ? 3 : g === 'plan' && linky ? 2 : 6)) continue;
      const had = out.length; take(r.note);
      if (out.length === had) continue;
      per[g] = (per[g] || 0) + 1; if (r.note.type === 'digest') per.digest = 1;
      if (out.length === 3) this.beside(out.slice(), opts.campaign || out.find((n) => n.campaign)?.campaign || '').forEach(take);
    }
    if (out.length && out.length < 3) this.beside(out.slice(), opts.campaign || out.find((n) => n.campaign)?.campaign || '').forEach(take);
    if (linky) { budget += 1250; max += 16; this.links(query, { ...opts, skip, everywhere, max: 16 }).forEach(take); }
    // the news comes on top of that, so it never pushes an answer out
    const likely = opts.campaign || out.find((n) => n.campaign)?.campaign || '';
    const news = this.news({ campaign: opts.campaign, likely, lean: opts.lean, max: LATELY.test(toLatin(query).toLowerCase()) ? 6 : 3 });
    budget += 340; max += 6; news.forEach(take);
    if (whole) for (const quick of [true, false]) for (const n of this.notes) if ((!n.campaign || n.campaign === likely) && ['script', 'pagetext', 'hostchat'].includes(n.type) !== quick) take(n);
    return out.map((n) => (news.includes(n) ? { ...n, news: true } : n));
  }
}
