// Puts the whole dashboard into one file: index.html. Run: npm run build
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const logo = `data:image/png;base64,${fs.readFileSync(path.join(root, 'dashboard/logo.png')).toString('base64')}`;

const js = await build({ entryPoints: [path.join(root, 'dashboard/app.js')], bundle: true, write: false, format: 'iife', target: 'es2022', minify: true, charset: 'utf8', legalComments: 'none' });
const css = await build({ stdin: { contents: read('dashboard/styles.css'), loader: 'css' }, write: false, minify: true, charset: 'utf8' });
const code = js.outputFiles[0].text.replace('%LOGO%', logo);
if (/<\/script/i.test(code)) throw new Error('The script would end early.');
const html = read('dashboard/shell.html').replaceAll('%LOGO%', () => logo).replace('%CSS%', () => css.outputFiles[0].text.trim()).replace('%JS%', () => code.trim());
fs.writeFileSync(path.join(root, 'index.html'), html);
console.log(`index.html ${(html.length / 1024).toFixed(0)} KB`);
