// Word, Excel and CSV files people drop on the desk, read in a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { build } from 'esbuild';
import { strToU8, zipSync } from 'fflate';
import { chromium } from 'playwright-core';

const zip = (files) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))).toString('base64');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'; const X = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const p = (t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`; const tc = (t) => `<w:tc>${p(t)}</w:tc>`;
const DOCX = zip({ 'word/document.xml': `<w:document ${W}><w:body>${p('Price is ₹999 till Sunday')}<w:tbl><w:tr>${tc('Bonus')}${tc('Who')}</w:tr><w:tr>${tc('Checklist &amp; map')}${tc('Everyone')}</w:tr></w:tbl></w:body></w:document>` });
const XLSX = zip({
  'xl/styles.xml': `<styleSheet ${X}><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="165" formatCode="&quot;₹&quot;#,##0"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`,
  'xl/sharedStrings.xml': `<sst ${X}><si><t>Day 1</t></si></sst>`,
  'xl/worksheets/sheet1.xml': `<worksheet ${X}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="1"><v>46396</v></c><c r="C1" s="2" t="n"><v>46396.8125</v></c><c r="E1" s="3"><v>4999</v></c></row></sheetData></worksheet>` });

test('plans and past questions come out the way people wrote them', { timeout: 60000 }, async (t) => {
  const js = await build({ stdin: { contents: "import * as F from './dashboard/lib/files.js'; window.F = F;", resolveDir: path.resolve(import.meta.dirname, '../..') }, bundle: true, write: false, format: 'iife' });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] }); t.after(() => browser.close());
  const page = await browser.newPage(); await page.addScriptTag({ content: js.outputFiles[0].text });
  const read = (fn, name, data, b64 = true) => page.evaluate(([f, n, d, b]) => window.F[f]([new File([b ? Uint8Array.from(atob(d), (c) => c.charCodeAt(0)) : d], n)]), [fn, name, data, b64]);
  assert.equal(await read('readPlan', 'plan.docx', DOCX), 'Price is ₹999 till Sunday\nBonus | Who\nChecklist & map | Everyone');
  assert.equal(await read('readPlan', 'plan.xlsx', XLSX), 'Day 1 | 9 Jan 2027 | 9 Jan 2027, 7:30 PM | 4999');
  assert.deepEqual(await read('readQuestions', 'chat.csv', 'time,name,text\n10:00,"Ravi, K","kya EMI hai, sir?"\n10:01,Asha,call me 9876543210\n', false), [{ q: 'kya EMI hai, sir?', n: 1 }, { q: 'call me [number removed]', n: 1 }]);
  await assert.rejects(read('readPlan', 'deck.pdf', 'x', false), /PDFs can’t be read here/);
});
