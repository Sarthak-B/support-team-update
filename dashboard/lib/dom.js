// Small drawing helpers: safe HTML, a gentle re-draw that keeps what you're typing, icons, toasts and sheets.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Safe(String(s ?? ''));
// h`<p>${anything}</p>` : everything put in is escaped, unless it was made with h or raw
export function h(parts, ...vals) {
  let out = parts[0];
  vals.forEach((v, i) => {
    const one = (x) => (x instanceof Safe ? x.s : x === false || x === null || x === undefined ? '' : esc(x));
    out += (Array.isArray(v) ? v.map(one).join('') : one(v)) + parts[i + 1];
  });
  return new Safe(out);
}
export const when = (ok, make) => (ok ? make() : '');

// Only web, mail, phone and WhatsApp links may be opened from the desk
export const href = (u) => (/^(https?:|mailto:|tel:)/i.test(String(u || '').trim()) ? String(u).trim() : '#');
// Plain text with its links made tappable
export function linkify(text) {
  return raw(String(text ?? '').split(/(https?:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?।])/g).map((p, i) => (i % 2 ? `<a href="${esc(href(p))}" target="_blank" rel="noopener noreferrer">${esc(p.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60))}</a>` : esc(p))).join('').replace(/\n/g, '<br>'));
}

// ---------------------------------------------------------------- re-draw without losing focus, scroll or typed text
const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute('data-key') || n.id || '' : '');
function same(a, b) { return a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b); }
function morph(a, b) {
  if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return; }
  if (a.nodeType !== 1 || a.isEqualNode(b)) return;
  const live = a === document.activeElement;
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && !(name === 'open' && a.tagName === 'DETAILS')) a.removeAttribute(name);
  for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value && !(name === 'open' && a.tagName === 'DETAILS')) a.setAttribute(name, value);
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) {
    if (a.tagName === 'SELECT') { const v = a.value; kids(a, b); if ([...a.options].some((o) => o.value === v) && !b.hasAttribute('data-force')) a.value = v; else a.value = b.value; return; }
    if (b.hasAttribute('data-force') && !live) { a.value = b.value; if ('checked' in a) a.checked = b.checked; }
    return;
  }
  if (a.hasAttribute('data-own')) return; // this part draws itself
  kids(a, b);
}
function kids(a, b) {
  const old = [...a.childNodes]; let at = 0;
  const keyed = new Map(old.filter(keyOf).map((n) => [keyOf(n), n]));
  for (const nb of [...b.childNodes]) {
    let hit = null; const k = keyOf(nb);
    if (k && keyed.has(k) && same(keyed.get(k), nb)) hit = keyed.get(k);
    else if (!k) { let j = at; while (j < old.length && (old[j].__used || keyOf(old[j]))) j++; if (j < old.length && same(old[j], nb)) { hit = old[j]; at = j + 1; } }
    const ref = a.childNodes[[...b.childNodes].indexOf(nb)] || null;
    if (hit) { hit.__used = true; morph(hit, nb); if (ref !== hit) a.insertBefore(hit, ref); } else { const c = nb.cloneNode(true); c.__used = true; a.insertBefore(c, ref); }
  }
  while (a.childNodes.length > b.childNodes.length) a.lastChild.remove();
  a.childNodes.forEach((n) => { delete n.__used; });
}
export function paint(root, html) {
  const t = document.createElement('template');
  t.innerHTML = String(html);
  kids(root, t.content);
}

// ---------------------------------------------------------------- icons (drawn for the desk, one line weight)
const I = {
  ask: '<path d="M4 5.5h16v10.5H11l-4.5 4V16H4z"/><path d="M8 9h8M8 12.5h5"/>',
  calendar: '<path d="M4 6h16v14H4zM4 10.5h16M8.5 3.5V8M15.5 3.5V8"/><path d="M8 14.5h2.5"/>',
  campaign: '<path d="M5 21V4M5 5h11.5l-2 4 2 4H5"/>',
  questions: '<path d="M7.5 12V6.2a1.6 1.6 0 0 1 3.2 0V11m0-1V4.8a1.6 1.6 0 0 1 3.2 0V11m0-4.4a1.6 1.6 0 0 1 3.1 0v7.2c0 4-2.3 6.7-5.9 6.7-2.9 0-4.5-1.3-5.9-3.9L3.4 13a1.6 1.6 0 0 1 2.7-1.6L7.5 13"/>',
  past: '<path d="M4 7h16M4 12h10M4 17h7"/><path d="m16.5 14.5 3 3-3 3"/>',
  updates: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4"/>',
  guide: '<path d="M12 6.5C10 5 7 4.5 4 4.5v13.5c3 0 6 .5 8 2 2-1.5 5-2 8-2V4.5c-3 0-6 .5-8 2zM12 6.5V20"/>',
  copy: '<path d="M9 9h11v11H9z"/><path d="M5.5 15H4V4h11v1.5"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M6 18l2.1-2.1M15.9 8.1 18 6"/>',
  agent: '<path d="M5 9h14v9H5zM12 9V5.5M9 13v1.5M15 13v1.5"/><circle cx="12" cy="4.5" r="1"/><path d="M2.5 12v3M21.5 12v3"/>',
  upload: '<path d="M12 16V4.5M7 9l5-5 5 5M4.5 15.5V20h15v-4.5"/>',
  person: '<circle cx="12" cy="8" r="3.7"/><path d="M4.5 20c1-4 4-6 7.5-6s6.5 2 7.5 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>', right: '<path d="m9.5 6 6 6-6 6"/>', down: '<path d="m6 9.5 6 6 6-6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  mail: '<path d="M3.5 6h17v12h-17zM4 6.5l8 6.5 8-6.5"/>',
  warn: '<path d="M12 4 2.5 20h19zM12 10v4.5M12 17.3v.2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.5l3.5 2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>',
  trash: '<path d="M5 7h14M9 7V4.5h6V7M7 7l1 13h8l1-13"/>',
  more: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  out: '<path d="M14 4.5H5v15h9M10 12h10.5M16.5 8l4 4-4 4"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.7"/>',
  redo: '<path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4L19.5 9M19.5 4v5h-5"/>',
};
export const icon = (n, cls = '') => raw(`<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${I[n] || ''}</svg>`);

// ---------------------------------------------------------------- messages, copying
let toastT;
export function toast(text, kind = 'ok') {
  const el = document.getElementById('toast');
  el.textContent = text; el.dataset.kind = kind; el.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, kind === 'bad' ? 7000 : 2600);
}
export async function copyText(text, done = 'Copied') {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select();
    try { document.execCommand('copy'); } catch { /* nothing else to try */ } t.remove();
  }
  toast(done);
}
