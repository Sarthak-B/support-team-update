// Try the page reader on your own computer:  node agent/try-page.mjs https://flexifunnels.com/
import { withBrowser, readPage, pageText } from './page.mjs';
import { tokensOf } from '../core/text.mjs';

const url = process.argv[2] || 'https://flexifunnels.com/';
const t = Date.now();
const r = await withBrowser((c) => readPage(c, url));
const text = pageText(r);
if (process.argv[3]) (await import('node:fs')).writeFileSync(process.argv[3], text);
console.log(JSON.stringify({
  title: r.title, kind: r.kind, lines: r.blocks.length, hidden: r.blocks.filter((b) => b.hidden).length, links: r.links.length,
  pictures: r.images.length, pictures_with_text: r.images.filter((i) => i.text).length, videos: r.videos.length, forms: r.forms.length,
  leads_to: r.more.map((m) => `${m.title} (${m.blocks.length} lines)`), thumb_kb: Math.round((r.thumb || '').length * 0.75 / 1024), tokens: tokensOf(text), seconds: Math.round((Date.now() - t) / 100) / 10,
}, null, 1));
if (!process.argv[3]) console.log(text.slice(0, 3000));
