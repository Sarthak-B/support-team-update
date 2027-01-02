// What the links from a chat open. A link is often posted without a word next to it, so its page has to say what it is.
// Only the top of the page is fetched and nothing on it is run. Every address is checked first, and so is every redirect.
import { lookup } from 'node:dns/promises';
import { rows, when, DAY } from '../core/records.mjs';
import { linksOf } from '../core/captions.mjs';
import { bareLink } from '../core/links.mjs';
import { clip, squash } from '../core/text.mjs';
import { checkUrl } from './page.mjs';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 FlexiSupportDesk/1.0';
const NOTHING = /^(just a moment|attention required|access denied|are you a robot|checking your browser|security check|sign ?in|log ?in|error|404|403|forbidden|not found|page not found|untitled|home|index|redirecting|loading)\b.{0,24}$/i;
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: ', ', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
const plain = (t) => squash(String(t || '').replace(/<[^>]+>/g, ' ').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, x, n) => (d || x ? String.fromCodePoint(Math.min(0x10ffff, parseInt(d || x, d ? 10 : 16)) || 32) : ENTITY[n.toLowerCase()] ?? m)));
export function headOf(html) {
  const meta = (name) => { const tag = html.match(new RegExp(`<meta[^>]*(?:property|name)\\s*=\\s*["']?${name}["'\\s][^>]*>`, 'i'))?.[0]; const c = tag?.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)')/i); return plain(c?.[1] ?? c?.[2]); };
  const big = [...html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').matchAll(/<h[12][^>]*>([\s\S]{1,600}?)<\/h[12]>/gi)].map((m) => plain(m[1])).filter((t) => t.length > 3);
  const names = [meta('og:title'), plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]), big[0]].filter((t) => t && !NOTHING.test(t));
  const title = names[0] || ''; const about = [meta('og:description'), meta('description'), ...big].find((t) => t && t.length > 12 && t.toLowerCase() !== title.toLowerCase() && !NOTHING.test(t)) || '';
  return { title: clip(title.replace(/\n/g, ' '), 110), about: clip(about.replace(/\n/g, ' '), 170) };
}

// Attendees post links too, so a name that leads into a private network is not opened either
const PRIVATE = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.|^(::1?$|f[cd]|fe80|::ffff:)/i;
export const isPublic = (all) => all.length > 0 && all.every((a) => !PRIVATE.test(a.address));

export async function peek(url) {
  let u = checkUrl(url);
  for (let hop = 0; hop < 7; hop++) {
    if (process.env.DESK_TEST === 'local') { if (u.hostname !== '127.0.0.1') return null; } else if (!isPublic(await lookup(u.hostname, { all: true }))) return null; // tests never leave the computer
    const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.5', 'Accept-Language': 'en-IN,en;q=0.9' } });
    const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (to) { await res.body?.cancel(); u = checkUrl(new URL(to, u).href); continue; }
    const end = bareLink(u.href) === bareLink(url) ? {} : { leads: clip(u.href, 300) };
    if (!res.ok) { await res.body?.cancel(); return [404, 410].includes(res.status) ? { gone: true, ...end } : null; }
    const name = decodeURIComponent(res.headers.get('content-disposition')?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1] || '');
    if (!/html/i.test(res.headers.get('content-type') || 'html')) { await res.body?.cancel(); return { title: clip(name || u.pathname.split('/').pop() || 'A file', 110), about: '', ...end }; }
    let html = ''; const read = new TextDecoder(); for await (const part of res.body) { html += read.decode(part, { stream: true }); if (html.length > 700000) break; }
    const head = headOf(html); return head.title || head.about ? { ...head, ...end } : null;
  }
  return null;
}

// Opens the links nobody has looked at yet, the newest sessions first. A link that was posted in many sessions is opened once.
export async function openLinks(store, { most = 90, minutes = 3 } = {}) {
  const { db } = store; const known = new Map(); const todo = new Map(); const began = Date.now(); const now = new Date().toISOString();
  const scripts = rows(db, 'script').filter((k) => db.session[k.id] && !db.session[k.id].hidden).sort((a, b) => when(db.session[b.id].start) - when(db.session[a.id].start));
  for (const k of scripts) for (const l of linksOf(k)) if (l.opened_at && !known.has(bareLink(l.url))) known.set(bareLink(l.url), l);
  for (const by of ['team', 'chat']) for (const k of scripts) for (const l of linksOf(k)) {
    const key = bareLink(l.url); if (l.by !== by || known.has(key) || todo.has(key) || todo.size >= most || (l.tries || 0) >= 3 || Date.now() - when(l.tried_at) < DAY * 0.8) continue;
    todo.set(key, l.url);
  }
  const got = new Map(); const queue = [...todo]; let found = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (queue.length && Date.now() - began < minutes * 60000) { const [key, url] = queue.shift(); const r = await peek(url).catch(() => null); got.set(key, r); if (r) found++; }
  }));
  for (const k of scripts) {
    let fresh = false; const links = linksOf(k).map((l) => {
      const key = bareLink(l.url); if (l.opened_at) return l;
      const r = got.has(key) ? got.get(key) : known.get(key); if (r === undefined) return l;
      fresh = true; if (!r) return { ...l, tries: (l.tries || 0) + 1, tried_at: now };
      const { tries, tried_at, ...rest } = l; return { ...rest, title: r.title || '', about: r.about || '', ...(r.leads ? { leads: r.leads } : {}), ...(r.gone ? { gone: true } : {}), opened_at: r.opened_at || now };
    });
    if (fresh) await store.put('script', k.id, { ...k, links });
  }
  return { tried: got.size, found };
}
