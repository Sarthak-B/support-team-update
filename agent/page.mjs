// Opens a page in Chrome and brings back everything on it: every line of text (also inside popups and closed
// FAQs), text inside pictures, links, buttons, forms, videos, and the checkout or pricing pages it leads to.
// Ad and analytics scripts are blocked, so the agent's visits never count as traffic.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { squash, clip } from '../core/text.mjs';
import { redact } from '../core/captions.mjs';

const run = promisify(execFile);
const CHROMES = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const TRACKERS = /(facebook\.(net|com)\/(tr|en_US)|connect\.facebook|google-analytics|googletagmanager|googleadservices|doubleclick|analytics\.google|clarity\.ms|hotjar|mouseflow|segment\.(io|com)|mixpanel|tiktok|snap\.licdn|ads-twitter|bat\.bing|quora\.com\/_\/ad|pixel\.|tawk\.to|intercom|crisp\.chat|onesignal|wisepops)/i;
const OWN = /(^|\.)(flexifunnels\.com|funnelgrowthsummit\.com|saurabhbhatnagar\.com|flexiagent\.[a-z]+)$/i;

export class PageError extends Error {
  constructor(message, hint = '') { super(message); this.hint = hint; this.expected = true; }
}

export function checkUrl(raw) {
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(String(raw).trim()) ? String(raw).trim() : `https://${String(raw).trim()}`); } catch { throw new PageError('That isn’t a web address.', 'Paste the full link, starting with https://'); }
  if (!/^https?:$/.test(u.protocol)) throw new PageError('Only web links can be read.');
  const h = u.hostname;
  if (process.env.DESK_TEST === 'local' && h === '127.0.0.1') return u;
  if (!h.includes('.') || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h.includes(':') || /\.(local|internal)$/i.test(h)) throw new PageError('That address isn’t on the public internet.');
  return u;
}

// ---------------------------------------------------------------- plans kept in Google Docs or Sheets
async function googleFile(u) {
  const doc = u.href.match(/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]{20,})/);
  const sheet = u.href.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,})/);
  if (!doc && !sheet) return null;
  const gid = u.href.match(/[#?&]gid=(\d+)/)?.[1];
  const url = doc ? `https://docs.google.com/document/d/${doc[1]}/export?format=txt` : `https://docs.google.com/spreadsheets/d/${sheet[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
  const res = await fetch(url, { redirect: 'follow' });
  const body = await res.text();
  if (!res.ok || /accounts\.google\.com/.test(res.url) || /^\s*<!doctype html/i.test(body)) {
    throw new PageError('Google didn’t let the desk open this file.', 'Share it as “Anyone with the link can view”, or paste the plan as text.');
  }
  const lines = doc ? body.split(/\r?\n/) : csvRows(body).map((r) => r.map((c) => squash(c)).filter(Boolean).join(' | '));
  const blocks = lines.map((t) => ({ h: 0, t: redact(squash(t)) })).filter((b) => b.t);
  return { url: u.href, final_url: u.href, title: doc ? clip(blocks[0]?.t || 'Google Doc', 90) : 'Google Sheet', description: '', kind: 'plan', blocks, links: [], images: [], videos: [], forms: [], more: [] };
}
export function csvRows(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------- runs inside the page
function extract() {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'VIDEO', 'AUDIO']);
  const OWNLINE = new Set(['A', 'BUTTON', 'LI', 'TD', 'TH', 'LABEL', 'SUMMARY', 'OPTION']);
  const tidy = (t) => t.replace(/[ \t\u00a0\u200b\ufeff]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const shown = (el) => {
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
    return !!(el.offsetWidth || el.offsetHeight);
  };
  const styles = new Map();
  const styleOf = (el) => { let s = styles.get(el); if (!s) styles.set(el, (s = getComputedStyle(el))); return s; };
  const holder = (node) => {
    let el = node.parentElement;
    while (el && el !== document.body) {
      if (OWNLINE.has(el.tagName)) return el;
      const d = styleOf(el).display;
      if (d !== 'inline' && d !== 'contents' && !(d === 'inline-block' && /^(SPAN|B|STRONG|EM|I|U|FONT)$/.test(el.tagName))) return el;
      el = el.parentElement;
    }
    return el || document.body;
  };
  const blocks = new Map();
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        if (!n.data.trim()) { const last = blocks.get(holder(n)); if (last) last.t += ' '; continue; }
        const h = holder(n);
        const b = blocks.get(h);
        if (b) b.t += n.data; else blocks.set(h, { el: h, t: n.data });
      } else if (n.nodeType === 1) {
        if (n.tagName === 'BR') { const b = blocks.get(holder(n)); if (b) b.t += '\n'; continue; }
        if (SKIP.has(n.tagName) || n.matches('[class*="country-list"], [class*="country_list"], [id*="country-listbox"], [class*="iti__dropdown"]')) continue;
        walk(n);
        if (n.shadowRoot) walk(n.shadowRoot);
      }
    }
  };
  walk(document.body);
  const out = []; const seen = new Set();
  const TIMER = /^[\s\d:|.\-–]*((days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)?[\s\d:|.\-–]*)*$/i;
  for (const visiblePass of [true, false]) {
    for (const b of blocks.values()) {
      const vis = shown(b.el);
      if (vis !== visiblePass) continue;
      const t = tidy(b.t);
      if (!t || (TIMER.test(t) && !/[₹$%]/.test(t))) continue;
      const k = t.toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(k) || (!vis && t.length < 20)) continue;
      seen.add(k);
      const size = parseFloat(styleOf(b.el).fontSize) || 16;
      const tag = b.el.tagName;
      const h = /^H[1-6]$/.test(tag) ? +tag[1] : size >= 40 ? 1 : size >= 29 ? 2 : size >= 23 ? 3 : 0;
      const a = b.el.closest('a[href]');
      out.push({ h, t, ...(vis ? {} : { hidden: 1 }), ...(a || tag === 'BUTTON' ? { link: 1 } : {}) });
    }
  }
  const abs = (u) => { try { return new URL(u, location.href).href; } catch { return ''; } };
  const links = []; const lk = new Set();
  for (const a of document.querySelectorAll('a[href], [data-href], button[onclick*="http"]')) {
    const raw = a.getAttribute('href') || a.getAttribute('data-href') || (a.getAttribute('onclick') || '').match(/https?:\/\/[^'"]+/)?.[0] || '';
    const url = abs(raw);
    if (!url || /^(javascript|about):/i.test(url)) continue;
    if (url.split('#')[0] === location.href.split('#')[0]) continue;
    const text = tidy(a.innerText || a.getAttribute('aria-label') || a.querySelector('img')?.alt || '').slice(0, 120);
    const k = url + text;
    if (!lk.has(k)) { lk.add(k); links.push({ text, url }); }
  }
  const images = []; let id = 0;
  const note = (el, url, alt) => {
    const r = el.getBoundingClientRect();
    if (r.width < 170 || r.height < 50 || !shown(el)) return;
    el.setAttribute('data-desk-img', String(id));
    images.push({ id: id++, src: url, alt: /\s/.test(alt || '') ? alt.trim().slice(0, 200) : '', w: Math.round(r.width), h: Math.round(r.height) });
  };
  for (const i of document.images) if (!/^data:image\/svg/.test(i.currentSrc || i.src)) note(i, abs(i.currentSrc || i.src), i.alt);
  for (const el of document.querySelectorAll('div,section,span')) {
    const bg = styleOf(el).backgroundImage;
    const m = bg && bg.match(/url\("?(https?:[^")]+)"?\)/);
    if (m && !(el.innerText || '').trim()) note(el, m[1], '');
  }
  const videos = [...document.querySelectorAll('iframe, video')].map((v) => v.currentSrc || v.src || v.getAttribute('data-src') || '').filter((u) => /youtube|youtu\.be|vimeo|wistia|loom|vidyard|\.mp4|\.m3u8/i.test(u));
  const forms = [...document.querySelectorAll('form, [data-form]')].slice(0, 8).map((f) => ({
    fields: [...new Set([...f.querySelectorAll('input:not([type=hidden]), select, textarea')].map((i) => tidy(i.placeholder || i.getAttribute('aria-label') || i.name || '')).filter(Boolean))].slice(0, 15),
    button: tidy(f.querySelector('button, input[type=submit], [type=button]')?.innerText || f.querySelector('input[type=submit]')?.value || ''),
  }));
  const pay = /razorpay|cashfree|stripe|instamojo|payu|paypal|checkout/i.test(document.documentElement.innerHTML) && /pay|order|card|upi|₹|\$|inr/i.test(document.body.innerText);
  return {
    title: tidy(document.title), description: document.querySelector('meta[name=description]')?.content || document.querySelector('meta[property="og:description"]')?.content || '',
    final_url: location.href, blocks: out, links, images, videos: [...new Set(videos)], forms, pay, height: document.documentElement.scrollHeight,
  };
}

const GUARD = /^(just a moment|attention required|access denied|are you a robot|checking your browser|verify(ing)? you are human|security check)/i;
const guarded = () => new PageError('This site doesn’t let the agent in, so it couldn’t be read.', 'Open the page yourself, copy its text and add it to the campaign as a plan.');

async function open(context, url, timeout = 45000) {
  const page = await context.newPage();
  let res;
  try { res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout }); } catch (e) {
    await page.close();
    if (/ERR_NAME_NOT_RESOLVED/.test(e.message)) throw new PageError('There is no website at that address.', 'Check the link for typing mistakes.');
    throw new PageError('The page didn’t open.', /Timeout/.test(e.message) ? 'It took too long. Try again in a minute.' : 'Open the link yourself to check that it works.');
  }
  const status = res?.status() || 200;
  if (status >= 400) {
    await page.close();
    if ([401, 403, 429].includes(status)) throw guarded();
    throw new PageError(status === 404 ? 'That page doesn’t exist (404).' : `The page answered with an error (${status}).`, status === 404 ? 'Check that it is published and the link is right.' : '');
  }
  await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
  await page.evaluate(async () => {
    document.querySelectorAll('details').forEach((d) => { d.open = true; });
    document.querySelectorAll('img[loading=lazy]').forEach((i) => { i.loading = 'eager'; });
    const step = Math.max(500, innerHeight * 0.9);
    for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 60000); y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 90)); }
    scrollTo(0, 0);
  }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  return page;
}

// ---------------------------------------------------------------- text inside pictures
let canOcr;
async function ocrReady() {
  const look = () => run('tesseract', ['--list-langs']).then((r) => (/\bhin\b/.test(r.stdout + r.stderr) ? 'eng+hin' : 'eng')).catch(() => '');
  if (canOcr !== undefined) return canOcr;
  canOcr = await look();
  // GitHub's computers come without it. It is fetched only when there is a page to read, along with a Hindi font.
  if (!canOcr && process.env.GITHUB_ACTIONS) {
    await run('sudo', ['sh', '-c', 'apt-get update -qq; apt-get install -y -qq --no-install-recommends tesseract-ocr tesseract-ocr-hin fonts-lohit-deva'], { timeout: 240000, maxBuffer: 1 << 24 }).catch(() => {});
    canOcr = await look();
  }
  return canOcr;
}
async function ocr(file) {
  const lang = await ocrReady();
  if (!lang) return '';
  const { stdout } = await run('tesseract', [file, 'stdout', '-l', lang, '--psm', '3', 'tsv'], { maxBuffer: 1 << 24, timeout: 40000 }).catch(() => ({ stdout: '' }));
  const lines = new Map();
  for (const row of stdout.split('\n').slice(1)) {
    const c = row.split('\t');
    if (c.length < 12 || +c[10] < 55 || !c[11].trim()) continue;
    const k = c.slice(2, 5).join('.');
    lines.set(k, `${lines.get(k) || ''} ${c[11].trim()}`);
  }
  const text = [...lines.values()].map((l) => squash(l)).filter((l) => /[a-z\u0900-\u097F]{2,}|\d{2,}/i.test(l)).join('\n');
  const words = text.match(/[a-z\u0900-\u097F]{3,}/gi) || [];
  return words.length >= 3 ? redact(text) : '';
}

// Screenshots of happy customers: kept out of the AI's reading, they only cost time
const PRAISE = /to (host|everyone|hosts)\b|host and panelists|doers?['’]? ?s? community|\b(like|love)\b.{0,12}\breply\b|\breply\b.{0,20}\bshare\b|\bcomments?\b.{0,20}\bshares?\b|thank(s| you| u)\b.{0,60}\b(sir|saurabh|flexi)|(sir|saurabh|flexi).{0,80}thank(s| you| u)\b|closed .{0,20}(client|deal)|my first (sale|client)|instagram handle/i;
const WORTH = /₹|\brs\b|\$|bonus|free|worth|off\b|price|offer|day|date|pm\b|am\b|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|limited|seat|ticket|guarantee|refund|emi|access|month|year|मुफ्त|फ्री/i;

async function picturesText(page, images, dir, max = 45) {
  if (!images.length || !(await ocrReady())) return;
  const todo = images.filter((i) => i.w * i.h < 6e6).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, max);
  let at = 0;
  const shots = [];
  // bars that stay on screen would cover the pictures
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('body *')) { const p = getComputedStyle(el).position; if (p === 'fixed' || p === 'sticky') el.style.setProperty('visibility', 'hidden', 'important'); }
  }).catch(() => {});
  for (const im of todo) {
    const file = path.join(dir, `img${im.id}.png`);
    const ok = await page.locator(`[data-desk-img="${im.id}"]`).first().screenshot({ path: file, timeout: 5000, animations: 'disabled' }).then(() => true).catch(() => false);
    if (ok) shots.push([im, file]);
  }
  const worker = async () => { while (at < shots.length) { const [im, file] = shots[at++]; im.text = await ocr(file); } };
  await Promise.all([worker(), worker(), worker()]);
}

// ---------------------------------------------------------------- the page and where it leads
function leadsTo(read) {
  const from = new URL(read.final_url);
  const score = (l) => {
    let u; try { u = new URL(l.url); } catch { return 0; }
    if (!/^https?:$/.test(u.protocol) || (!OWN.test(u.hostname) && u.hostname !== from.hostname)) return 0;
    if (u.pathname === from.pathname && u.hostname === from.hostname) return 0;
    if (/^(app|help|img|media|assets|feedback)\./i.test(u.hostname) || /privacy|terms|disclaimer|login|logout|\.(pdf|zip|png|jpe?g|mp4)$/i.test(u.href)) return 0;
    if (u.pathname === '/' && !u.search) return 0;
    const t = `${l.text} ${u.pathname}${u.search}`;
    return 1 + (/checkout|get\?id|buy|order|enrol|pricing|plan|price|offer|upgrade|claim|bonus|ticket|reserve|join|access|register/i.test(t) ? 3 : 0);
  };
  const seen = new Set();
  return read.links.map((l) => [score(l), l]).filter(([s]) => s > 1).sort((a, b) => b[0] - a[0])
    .filter(([, l]) => { const k = l.url.split('#')[0]; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3).map(([, l]) => l);
}

export function guessKind(r) {
  const u = r.final_url || r.url; const t = `${u} ${r.title}`.toLowerCase();
  if (/help\.|\/support\/solutions/.test(u)) return 'help';
  if (/terms|privacy|refund|policy|disclaimer/.test(t)) return 'policy';
  if (/thank|(^|[-/])ty([-/]|$)|congrat|welcome-aboard/.test(t)) return 'thankyou';
  if (/replay|recording/.test(t)) return 'replay';
  if (r.pay || /checkout|get\?id=/.test(t)) return 'checkout';
  const text = (r.blocks || []).map((b) => b.t).join(' ').toLowerCase();
  const prices = (text.match(/₹\s?\d|\brs\.?\s?\d|\$\s?\d/g) || []).length;
  const signup = /(register|reserve|save).{0,25}(seat|spot|free)|free (workshop|webinar|masterclass)/.test(text);
  return signup ? 'register' : prices >= 3 ? 'closing' : 'register';
}

export const textHash = (blocks) => createHash('sha256').update((blocks || []).map((b) => b.t.toLowerCase().replace(/\d+\s*(seats?|spots?|left|people|viewing|joined)/g, '#').replace(/\s+/g, ' ')).sort().join('\n')).digest('hex').slice(0, 24);

export async function withBrowser(fn) {
  await ocrReady();
  const executablePath = CHROMES.find((p) => p && fs.existsSync(p));
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio'], ...(proxy ? { proxy: { server: proxy } } : {}) });
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1.6, locale: 'en-IN', timezoneId: 'Asia/Kolkata', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 FlexiSupportDesk/1.0' });
    await context.route('**/*', (r) => {
      const q = r.request();
      return TRACKERS.test(q.url()) || q.resourceType() === 'media' ? r.abort() : r.continue();
    });
    return await fn(context);
  } finally { await browser.close(); }
}

export async function readPage(context, rawUrl, { light = false } = {}) {
  const u = checkUrl(rawUrl);
  const g = await googleFile(u);
  if (g) return { ...g, hash: textHash(g.blocks), read_at: new Date().toISOString() };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-'));
  try {
    const page = await open(context, u.href);
    const read = await page.evaluate(extract);
    if (GUARD.test(read.title) && read.blocks.length < 15) throw guarded();
    if (/accounts\.google\.com|\/login|\/signin/i.test(read.final_url) && !/login|signin/i.test(u.href)) throw new PageError('This page asks for a login, so the desk can’t read it.', 'Use the public link, or paste the text.');
    const out = { url: u.href, ...read, blocks: read.blocks.map((b) => ({ ...b, t: redact(b.t) })) };
    if (!light) {
      out.thumb = await page.screenshot({ type: 'jpeg', quality: 62, clip: { x: 0, y: 0, width: 1366, height: 854 }, scale: 'css' }).then((b) => b.toString('base64')).catch(() => '');
      await picturesText(page, out.images, dir);
      out.more = [];
      for (const l of leadsTo(out)) {
        try {
          const p2 = await open(context, l.url, 25000);
          const r2 = await p2.evaluate(extract);
          await p2.close();
          if (r2.blocks.length > 2) out.more.push({ url: r2.final_url, title: r2.title, from: l.text, blocks: r2.blocks.map((b) => ({ ...b, t: redact(b.t) })).slice(0, 220), links: r2.links.slice(0, 30) });
        } catch { /* a linked page that doesn't open isn't a reason to stop */ }
      }
    }
    await page.close();
    if (!out.blocks.length && !out.images.some((i) => i.text)) throw new PageError('The page opened but there was nothing to read on it.', 'Check that it is published.');
    const worth = (i) => i.text && (WORTH.test(i.text) ? 2 : 1);
    return {
      url: out.url, final_url: out.final_url, title: out.title, description: squash(out.description), kind: guessKind(out), blocks: out.blocks,
      links: out.links.slice(0, 120), images: out.images.filter((i) => i.text || i.alt).sort((a, b) => (worth(b) || 0) - (worth(a) || 0)).map(({ src, alt, text }) => ({ src, alt, text, ...(text && PRAISE.test(text) ? { praise: 1 } : {}) })),
      videos: out.videos, forms: out.forms, more: out.more || [], thumb: out.thumb, hash: textHash(out.blocks), read_at: new Date().toISOString(),
    };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// The whole page as text, in the order a visitor sees it, for the AI
export function pageText(r, { pictures = 9000 } = {}) {
  const line = (b) => `${b.h ? `${'#'.repeat(Math.min(3, b.h))} ` : ''}${b.hidden ? '(popup or closed section) ' : ''}${b.t.replace(/\n+/g, ' / ')}`;
  const parts = [r.blocks.map(line).join('\n')];
  const pics = []; let used = 0;
  for (const i of r.images || []) if (i.text && !i.praise && used < pictures) { pics.push(`Picture: ${i.text.replace(/\n/g, ' / ')}`); used += i.text.length; }
  if (pics.length) parts.push(`\nText inside pictures\n${pics.join('\n')}`);
  if (r.videos?.length) parts.push(`\nVideos on the page: ${r.videos.slice(0, 8).join(' , ')}`);
  const forms = (r.forms || []).filter((f) => f.fields.length);
  if (forms.length) parts.push(`\nForms: ${forms.map((f) => `${f.fields.join(', ')}${f.button ? ` [button: ${f.button}]` : ''}`).join(' ; ')}`);
  const links = (r.links || []).filter((l) => l.text || /whatsapp|t\.me|tel:|mailto:/i.test(l.url)).slice(0, 40);
  if (links.length) parts.push(`\nLinks\n${links.map((l) => `${clip(l.text, 70) || 'link'}: ${l.url}`).join('\n')}`);
  for (const m of r.more || []) parts.push(`\nPage it leads to: ${m.title} ${m.url} (from "${clip(m.from, 60)}")\n${m.blocks.map(line).join('\n')}`);
  return parts.join('\n');
}
