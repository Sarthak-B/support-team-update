// Links: what customers ask for most. Finds them in a text, keeps the words next to them, and knows when two are the same.
import { clip, squash } from './text.mjs';

const TYPED = '(?:com|in|ai|co|io|org|net|app|me|ly|gl|link|page|site|online|live|gg|dev|to|so)';
// with https://, or the way people type it: sb.flexifunnels.com/bonus
const LINK = new RegExp(`https?:\\/\\/[^\\s<>"')\\]]+|(?<![\\w@./:-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+${TYPED}(?:\\/[^\\s<>"')\\]]*)?(?![\\w@-])`, 'gi');
const real = (m) => /^https?:/i.test(m) || /^www\.|\//i.test(m) || /\.(com|ai|io|org|net)$/i.test(m); // "ok.so" isn't one
// every link in a text, with its place: [{ url, from, to }]
export function spots(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(LINK)) {
    const s = m[0].replace(/[.,;:!?।*_]+$/, ''); if (!real(s)) continue;
    out.push({ url: /^https?:/i.test(s) ? s : `https://${s}`, from: m.index, to: m.index + s.length });
  }
  return out;
}
export const linksIn = (t) => [...new Set(spots(t).map((s) => s.url))];
// Changes only the text around the links: a phone number is hidden, a WhatsApp link keeps working
export function aroundLinks(text, fn) {
  let out = ''; let at = 0; const t = String(text ?? '');
  for (const s of spots(t)) { out += fn(t.slice(at, s.from)) + t.slice(s.from, s.to); at = s.to; }
  return out + fn(t.slice(at));
}
export const withoutLinks = (t) => { let out = ''; let at = 0; const s = String(t ?? ''); for (const x of spots(s)) { out += `${s.slice(at, x.from)} `; at = x.to; } return squash(out + s.slice(at)); };

export const OWN_SITE = /(^|\.)(flexifunnels\.com|funnelgrowthsummit\.com|saurabhbhatnagar\.com|flexiagent\.[a-z]+)$/i;
export const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
export const ownSite = (url) => OWN_SITE.test(hostOf(url));

// The same link, however it was written: no https, www, tracking or last slash
const TRACKING = /^(utm_\w+|fbclid|gclid|wbraid|gbraid|igsh(id)?|si|mc_[ce]id|_hs\w*|ref_src)$/i;
export function bareLink(url) {
  try {
    const u = new URL(url); for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    const q = u.searchParams.toString();
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.port ? `:${u.port}` : ''}${u.pathname.replace(/\/+$/, '')}${q ? `?${q}` : ''}${/^#[/!]/.test(u.hash) ? u.hash : ''}`;
  } catch { return ''; }
}
// A short name for it that is the same everywhere
export function linkId(url) {
  const s = bareLink(url); let a = 0xdeadbeef; let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
// The words in an address: sb.flexifunnels.com/prompt-pack gives "prompt pack". Ids made of letters and digits say nothing.
export function slugWords(url) {
  try {
    const u = new URL(url); let p = u.pathname; try { p = decodeURIComponent(p); } catch { /* as it is */ }
    const host = u.hostname.replace(/^www\./, '').split('.').slice(0, -1).filter((w) => !/^(sb|www|app|co|com)$/.test(w)).join(' ');
    return `${host} ${p.replace(/\.[a-z]{2,5}$/i, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w && w.length < 25 && !(w.length > 7 && /\d/.test(w))).join(' ')}`.trim();
  } catch { return ''; }
}

// ---------------------------------------------------------------- the words next to a link
const wordy = (t) => /\p{L}{2,}/u.test(t || '');
const PICTURES = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{27BF}\u{2B00}-\u{2BFF}\uFE0F\u20E3\u200D]+/gu;
const tidy = (t) => squash(String(t || '').replace(PICTURES, ' ').replace(/[*_~]{1,3}(?=\S)|(?<=\S)[*_~]{1,3}/g, '')).replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '').replace(/^\d{1,2}\s*[.)]\s+/, '');
// the last lines before a link, or the first ones after it
function nearest(text, before) {
  const lines = String(text || '').split('\n').map(tidy).filter(wordy); const out = [];
  for (const l of before ? [...lines].reverse() : lines) { if (out.join(' ').length + l.length > 180) break; if (before) out.unshift(l); else out.push(l); if (out.length === 3) break; }
  const last = before ? lines.at(-1) : lines[0];
  return out.join('. ') || (last ? (before ? `…${last.slice(-170).replace(/^\S*\s/, '')}` : clip(last, 170)) : '');
}
export const wordsFrom = (text, before = true) => nearest(text, before);
// [{ url, label }] for one message
export function linksWithWords(text) {
  const t = String(text || ''); const at = spots(t); const parts = []; let last = 0;
  for (const s of at) { parts.push(t.slice(last, s.from)); last = s.to; }
  parts.push(t.slice(last));
  const after = at.length > 1 && !wordy(tidy(parts[0])) && wordy(tidy(parts[1])); // "link (what it is), link (what it is)"
  return at.map(({ url }, i) => {
    const near = after ? nearest(parts[i + 1], false) : nearest(parts[i], true) || (i === at.length - 1 ? nearest(parts[i + 1], false) : '');
    return { url, label: near || nearest(parts.join('\n'), true) };
  });
}
