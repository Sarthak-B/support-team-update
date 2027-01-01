// Finds the notes that answer a question. Everything happens in the browser, so it is instant and free.
import { keys, likeness, toLatin, tokensOf, topics } from './text.mjs';

const TYPE_BOOST = { answer: 1.7, update: 1.45, ready: 1.3, fact: 1.25, heard: 1.15, calendar: 1.1, note: 1.15, pagefact: 1.05, hostchat: 1, link: 1.05, pagetext: 0.85, script: 0.8 };

// "kal ka session": yesterday's or tomorrow's. Days counted from today.
const DAYS = { aaj: [0], today: [0], tonight: [0], kal: [-1, 1], tomorrow: [1], yesterday: [-1], parso: [-2, 2], parson: [-2, 2] };
const daysIn = (q) => new Set((toLatin(q).toLowerCase().match(/[a-z]+/g) || []).flatMap((w) => DAYS[w] || []));

export class Finder {
  constructor(notes) {
    this.notes = notes;
    this.post = new Map();
    this.len = new Float32Array(notes.length);
    let total = 0;
    notes.forEach((n, i) => {
      const tf = new Map();
      for (const [k, w] of keys(n.title || '')) tf.set(k, (tf.get(k) || 0) + w * 1.6);
      for (const [k, w] of keys(n.text)) tf.set(k, (tf.get(k) || 0) + w);
      if (n.quote) for (const [k, w] of keys(n.quote)) tf.set(k, (tf.get(k) || 0) + w * 0.7);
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
      if (n.near != null) v *= (0.75 + 0.6 * n.near) * (days.has(n.days) ? (n.days > 0 ? 1.7 : 1.5) : 1); // this week's session before last month's
      out.push({ note: n, score: v, cover: (hit.get(i) || 0) / Math.max(1e-6, [...q].reduce((t, [k, w]) => t + (k[0] !== '~' ? w : 0), 0)) });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit);
  }

  // Answers that are ready to send: the team's own, and the ones prepared for the campaign
  ready(query, opts = {}) {
    return this.find(query, { ...opts, types: ['answer', 'ready'], limit: 12 })
      .map((r) => ({ ...r, like: Math.max(...String(r.note.title).split(' / ').map((t) => likeness(query, t))) }))
      .filter((r) => r.like >= 0.34)
      .sort((a, b) => b.like * (b.note.type === 'answer' ? 1.25 : 1) - a.like * (a.note.type === 'answer' ? 1.25 : 1))
      .slice(0, 4);
  }

  // What belongs to the best notes: the link the team posted for it, and anything they corrected later.
  // Nobody asks for these by name, so they would be missed.
  beside(lead, campaign) {
    this.extras ||= this.notes.filter((n) => ['hostchat', 'link', 'update', 'answer'].includes(n.type)).map((n) => ({ n, own: topics(n.text) }));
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

  // The handful of notes an AI needs: best first, from different places, within a size limit
  pick(query, { budget = 2300, max = 14, ...opts } = {}) {
    const found = this.find(query, { ...opts, limit: 60 });
    const out = []; const per = {}; const seen = new Set(); const told = {};
    let used = 0;
    const take = (n) => {
      if (out.length >= max || out.includes(n)) return;
      const sig = n.text.slice(0, 90).toLowerCase();
      const from = n.type === 'heard' ? '' : n.src?.[0]; // the same point, told again in another part of the brief
      if (seen.has(sig) || (from && told[from] >= 2)) return;
      const cost = Math.min(190, tokensOf(n.text) + 24);
      if (used + cost > budget) return;
      out.push(n); seen.add(sig); used += cost; if (from) told[from] = (told[from] || 0) + 1;
    };
    const top = found[0]?.score || 0;
    for (const r of found) {
      if (r.score < top * 0.16) break;
      const g = r.note.origin + (r.note.type === 'script' ? 's' : '');
      if ((per[g] || 0) >= (g === 'lives' ? 4 : 6)) continue;
      const had = out.length; take(r.note);
      if (out.length === had) continue;
      per[g] = (per[g] || 0) + 1;
      if (out.length === 3) this.beside(out.slice(), opts.campaign || out.find((n) => n.campaign)?.campaign || '').forEach(take);
    }
    if (out.length && out.length < 3) this.beside(out.slice(), opts.campaign || out.find((n) => n.campaign)?.campaign || '').forEach(take);
    return out;
  }
}
