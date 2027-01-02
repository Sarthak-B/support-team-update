// Reads the files people drop on the desk, right in the browser: captions, chats, plans and lists of past questions.
import { unzipSync, strFromU8 } from 'fflate';
import { parseVtt, parseChat, parsePlainTranscript, passages, redact, speakersIn, splitChat, teamIn } from '../../core/captions.mjs';
import { squash } from '../../core/text.mjs';

const text = (file) => file.text();
const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];

export function csvRows(t) {
  const sep = (t.split('\n')[0].match(/\t/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
  const out = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); out.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter((r) => r.some((c) => c.trim()));
}
// Excel keeps a date as a number and only its style says so. 46357 means 1 Dec 2026.
const DATE_IDS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]); const TIME_IDS = new Set([18, 19, 20, 21, 32, 33, 45, 46, 47]);
function dateStyles(styles) {
  if (!styles) return [];
  const doc = xml(styles); const own = new Map(all(doc, 'numFmt').map((f) => [f.getAttribute('numFmtId'), f.getAttribute('formatCode') || '']));
  return [...(all(doc, 'cellXfs')[0]?.children || [])].map((x) => {
    const id = x.getAttribute('numFmtId') || '0'; const code = (own.get(id) || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return { date: DATE_IDS.has(+id) || /[dy]|m{3}/i.test(code), time: TIME_IDS.has(+id) || +id === 22 || /h/i.test(code) };
  });
}
function asDate(v, { date, time }) {
  const n = Number(v); if (!(n > 0 && n < 2958466)) return v;
  const d = new Date(Math.round((n - 25569) * 86400) * 1000); const f = (o) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...o }).format(d);
  return [date && n >= 1 ? f({ day: 'numeric', month: 'short', year: 'numeric' }) : '', time || (date && n % 1 > 0) ? f({ hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase() : ''].filter(Boolean).join(', ');
}
function sheetRows(zip) {
  const read = (p) => (zip[p] ? strFromU8(zip[p]) : ''); const looks = dateStyles(read('xl/styles.xml'));
  const shared = read('xl/sharedStrings.xml') ? all(xml(read('xl/sharedStrings.xml')), 'si').map((s) => all(s, 't').map((t) => t.textContent).join('')) : [];
  const out = [];
  for (const p of Object.keys(zip).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()) {
    for (const r of all(xml(read(p)), 'row')) {
      const row = [];
      for (const c of all(r, 'c')) {
        const col = (c.getAttribute('r') || '').replace(/\d/g, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const v = all(c, 'v')[0]?.textContent ?? '';
        const kind = c.getAttribute('t'); const look = looks[+c.getAttribute('s')] || {};
        row[col < 0 ? row.length : col] = kind === 's' ? shared[+v] || '' : kind === 'inlineStr' ? all(c, 't').map((t) => t.textContent).join('') : v && (!kind || kind === 'n') && (look.date || look.time) ? asDate(v, look) : v;
      }
      if (row.some((x) => String(x || '').trim())) out.push(Array.from(row, (x) => x || ''));
    }
  }
  return out;
}
// Word: paragraphs as lines, and each row of a table on one line
function docText(zip) {
  const out = [];
  const words = (n) => { let s = ''; for (const c of n.childNodes) s += c.localName === 't' ? c.textContent : c.localName === 'tab' ? ' ' : c.localName === 'br' ? '\n' : c.childNodes?.length && c.localName !== 'del' ? words(c) : ''; return s; };
  const walk = (n) => { for (const c of n.children) { if (c.localName === 'p') out.push(words(c)); else if (c.localName === 'tbl') for (const r of [...c.children].filter((x) => x.localName === 'tr')) out.push([...r.children].filter((x) => x.localName === 'tc').map((x) => all(x, 'p').map(words).join(' ').trim()).join(' | ')); else if (c.children.length) walk(c); } };
  walk(xml(strFromU8(zip['word/document.xml'] || new Uint8Array())).documentElement);
  return out.join('\n');
}

async function open(file) {
  const n = file.name.toLowerCase();
  if (file.size > 30e6) throw new Error(`${file.name} is too big. Files up to 30 MB can be read.`);
  if (/\.(docx|xlsx)$/.test(n)) {
    let zip; try { zip = unzipSync(new Uint8Array(await file.arrayBuffer())); } catch { throw new Error(`${file.name} couldn’t be opened.`); }
    return n.endsWith('docx') ? { text: docText(zip) } : { rows: sheetRows(zip) };
  }
  if (/\.(vtt|txt|md|csv|tsv|srt|json|log)$/.test(n) || /^text\//.test(file.type)) return { text: await text(file) };
  if (/\.pdf$/.test(n)) throw new Error('PDFs can’t be read here. Open it in Google Docs and paste the text, or share a Google Doc link.');
  if (/\.(mp4|m4a|mp3|mov|wav)$/.test(n)) throw new Error('That’s the recording itself. The desk needs the closed caption (.vtt) and chat (.txt) files that come with it.');
  throw new Error(`${file.name} isn’t a kind of file the desk can read.`);
}

// Captions and chat for a session: sorts out by itself which file is which. known: teammates seen in other chats.
export async function readSession(files, team, known = []) {
  const cues = []; let chat = []; const names = [];
  for (const f of files) {
    const t = (await open(f)).text;
    if (t === undefined) throw new Error(`${f.name} isn’t a caption or chat file.`);
    if (/^\uFEFF?\s*WEBVTT/.test(t) || /-->/.test(t)) { cues.push(...parseVtt(t)); names.push('captions'); continue; }
    const c = parseChat(t);
    if (c.length >= 2 || (c.length && !/^\s*[[(]?\d/.test(t))) { chat = chat.concat(c); names.push('chat'); } else { cues.push(...parsePlainTranscript(t)); names.push('captions'); }
  }
  if (!cues.length && !chat.length) throw new Error('There were no captions or chat messages in these files.');
  cues.sort((a, b) => a.t0 - b.t0);
  return { passages: passages(cues), ...splitChat(chat, team, teamIn(chat, team, [...speakersIn(cues), ...known])), source: cues.length ? 'uploaded captions' : '', kinds: [...new Set(names)] };
}

export async function readPlan(files) {
  const out = [];
  for (const f of files) { const r = await open(f); out.push(r.text ?? r.rows.map((x) => x.map((c) => squash(c)).filter(Boolean).join(' | ')).join('\n')); }
  return redact(out.join('\n\n')).trim();
}

// Past questions: one per line, or the longest text column of a sheet
const ASKS = /^(text|body|chat|comment|ask)$|question|query|queries|issue|doubt|message|description|subject|problem/;
export function questionsFrom(rows) {
  if (!rows.length) return [];
  const width = Math.max(...rows.map((r) => r.length)); let best = 0; let top = -1;
  const head = rows[0].map((c) => String(c || '').toLowerCase());
  for (let c = 0; c < width; c++) {
    const cells = rows.slice(1, 80).map((r) => String(r[c] || ''));
    const words = cells.filter((x) => /[a-z\u0900-\u097F]{2,}\s+[a-z\u0900-\u097F]{2,}/i.test(x)).reduce((n, x) => n + Math.min(200, x.length), 0);
    const score = words + (ASKS.test(head[c] || '') ? 1e6 : 0) - (/(answer|reply|response|name|agent|email|phone|id$)/.test(head[c] || '') ? 1e6 : 0);
    if (score > top) { top = score; best = c; }
  }
  const named = ASKS.test(head[best] || '');
  return rows.slice(named ? 1 : 0).map((r) => redact(squash(r[best]))).filter((q) => q.length > 3);
}
export async function readQuestions(files) {
  const out = [];
  for (const f of files) {
    const r = await open(f);
    out.push(...(r.rows ? questionsFrom(r.rows) : /\.(csv|tsv)$/i.test(f.name) ? questionsFrom(csvRows(r.text)) : linesOf(r.text)));
  }
  return tally(out);
}
export const linesOf = (t) => t.split(/\r?\n/).map((l) => redact(squash(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')))).filter((l) => l.length > 3);
export function tally(list) {
  const m = new Map();
  for (const q of list) { const k = q.toLowerCase(); const e = m.get(k); if (e) e.n++; else m.set(k, { q: q.slice(0, 600), n: 1 }); }
  return [...m.values()].slice(0, 6000);
}
