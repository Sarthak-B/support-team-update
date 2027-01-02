// Links are what support is asked for most: every one in a chat or on a page has to be found again, in any words.
// All names, pages and links here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../core/links.mjs';
import * as V from '../core/captions.mjs';
import { emptyDb, linkBook, noteLine, notesOf } from '../core/records.mjs';
import { Finder, wantsLink } from '../core/search.mjs';
import { settle, unnumber, withLink } from '../core/reply.mjs';
import { strangeLinks } from '../core/check.mjs';

const NOW = Date.parse('2027-01-05T10:00:00+05:30'); const ist = (day, time = '19:30') => `2027-01-${day}T${time}:00+05:30`;
const CHAT = `00:01:05\tSaurabh Bhatnagar:\tWelcome everyone
00:12:02\tNeha Jain:\tAI tool ka link dijiye sir
00:12:05\tVikas:\tai tool link pls
00:12:10\tSaurabh Bhatnagar:\thttps://sb.flexifunnels.com/try-it
00:13:10\tPriya Sharma:\t🔥 Ads likhne wala tool yahan se lijiye 👇👇
00:13:14\tPriya Sharma:\thttps://tools.example.ai/ad-writer?utm_source=zoom
00:13:40\tPriya Sharma:\thttps://tools.example.ai/ad-writer
00:20:00\tTeam FlexiFunnels:\t🎁 Bonus 3: Prompt pack
Click here to get it 👇
https://sb.flexifunnels.com/prompt-pack
00:21:00\tRavi K:\tcheck my shop https://ravishop.example.com
00:21:30\tRavi K:\thttps://instagram.com/ravi
00:25:00\tIsha Yadav:\t1. Landing template - sb.flexifunnels.com/landing-template 2. Replay: https://sb.flexifunnels.com/replay-day-1.
00:25:30\tIsha Yadav:\thttps://sb.flexifunnels.com/landing-template
00:26:00\tIsha Yadav:\tSale tracker for everyone
00:26:20\tIsha Yadav:\thttps://notes.example.com/tracker-aabbccdd11223344
00:30:00\tIsha Yadav:\tWhatsApp support: https://wa.me/919876543210 ya call 98765 43210
00:30:20\tVikas:\tjoin my group https://chat.whatsapp.com/AbCd and https://t.me/vikas_p and https://wa.me/919812345678
00:30:30\tVikas:\thttps://sb.flexifunnels.com/prompt-pack not opening sir
00:30:40\tSaurabh Bhatnagar:\tType YES in the chat
00:30:45\tSaurabh Bhatnagar:\tClick here 👇 https://sb.flexifunnels.com/press-this
00:31:00\tSaurabh Bhatnagar:\thttps://a.example.com/x (Reels course) https://b.example.com/y (Ads course)
`;

test('every link in a chat is kept, with the words that say what it is', () => {
  const r = V.splitChat(V.parseChat(CHAT)); const of = (p) => r.links.find((l) => l.url.includes(p));
  assert.equal(of('prompt-pack').label, 'Bonus 3: Prompt pack. Click here to get it');
  assert.equal(of('landing-template').label, 'Landing template', 'typed without https://, in a numbered line'); assert.equal(of('landing-template').n, 2);
  assert.equal(of('replay-day-1').label, 'Replay'); assert.equal(of('replay-day-1').url, 'https://sb.flexifunnels.com/replay-day-1', 'without the full stop');
  assert.equal(of('tracker').label, 'Sale tracker for everyone', 'the message before the link says what it is');
  assert.deepEqual([of('a.example').label, of('b.example').label], ['Reels course', 'Ads course'], 'the words behind each link');
  assert.equal(of('try-it').label, ''); assert.match(of('try-it').asked, /ai tool ka link/, 'nobody named it, but people had just asked for it');
  // who posted it
  assert.equal(of('landing-template').by, 'team', 'Isha isn’t in the list of names, but she keeps posting our own links'); assert.equal(of('tracker').by, 'team');
  assert.deepEqual([of('ad-writer').by, of('ad-writer').n, of('ad-writer').label], ['chat', 2, 'Ads likhne wala tool yahan se lijiye'], 'kept, and marked as posted by someone we don’t know');
  assert.ok(of('ravishop')); assert.equal(of('chat.whatsapp').by, 'chat'); assert.ok(!of('instagram') && !of('t.me') && !of('919812345678'), 'attendees’ own profiles and numbers are left out');
  assert.equal(of('prompt-pack').label, 'Bonus 3: Prompt pack. Click here to get it', 'an attendee’s complaint isn’t its name'); assert.equal(of('press-this').label, '', '“click here” and “type YES” say nothing');
  // what isn't kept
  const all = JSON.stringify(r); assert.ok(!/Neha|Vikas|Ravi K|Priya|98765 43210|98123/i.test(all), 'no attendee names, no phone numbers'); assert.match(all, /wa\.me\/919876543210/, 'a WhatsApp link the team gave still works');
  assert.deepEqual(r.chat.names, ['saurabh bhatnagar', 'team flexifunnels', 'isha yadav']);
  // someone who speaks in the webinar, or was recognised in another chat, is team
  const chat = V.parseChat('00:01:00\tKabir Rao:\tTool: https://tools.example.ai/one\n00:02:00\tMeera Shah:\tForm: https://forms.example.com/two\n');
  const guest = Array.from({ length: 200 }, (_, i) => ({ who: i % 14 ? 'Saurabh Bhatnagar' : 'Meera Shah', text: 'x' })); assert.deepEqual(V.speakersIn(guest), ['saurabh bhatnagar'], 'an attendee who asked one question aloud isn’t on the panel');
  const cues = Array.from({ length: 20 }, (_, i) => ({ who: i % 2 ? 'Kabir Rao' : 'Saurabh Bhatnagar', text: 'x' }));
  assert.deepEqual(V.splitChat(chat, V.TEAM_NAMES, V.teamIn(chat, V.TEAM_NAMES, [...V.speakersIn(cues), 'meera shah'])).links.map((l) => l.by), ['team', 'team']);
  assert.deepEqual(V.splitChat(chat).links.map((l) => l.by), ['chat', 'chat']);
});
test('chats read before this still give the links the team posted', () => {
  const old = V.linksOf({ host: [{ t: 5, text: 'Day 2 ka tool 👇' }, { t: 9, text: 'https://sb.flexifunnels.com/day-2-tool' }, { t: 20, text: 'Only for the panel https://x.example.com/p', private: true }] });
  assert.deepEqual(old.map((l) => [l.url, l.label, l.by]), [['https://sb.flexifunnels.com/day-2-tool', 'Day 2 ka tool', 'team']]); assert.deepEqual(V.linksOf(undefined), []);
});
test('links are read the way people type them', () => {
  assert.deepEqual(L.linksIn('mail a@flexifunnels.com or flexifunnels.com/x, node.js v1.2 ok.so, 3.5 me, www.test.in and godaddy.com. see help.flexifunnels.com'), ['https://flexifunnels.com/x', 'https://www.test.in', 'https://godaddy.com', 'https://help.flexifunnels.com']);
  assert.equal(L.linkId('https://www.X.test/a/?utm_source=zoom'), L.linkId('http://x.test/a')); assert.notEqual(L.linkId('https://x.test/a?id=1'), L.linkId('https://x.test/a?id=2'));
  assert.equal(L.slugWords('https://sb.flexifunnels.com/business-lab_2'), 'flexifunnels business lab 2'); assert.equal(L.aroundLinks('call 98765 43210 https://wa.me/919876543210', V.redact), 'call [number removed] https://wa.me/919876543210');
  assert.deepEqual(strangeLinks('Go to https://x.test/new or sb.flexifunnels.com/a', 'we have https://sb.flexifunnels.com/a.'), ['https://x.test/new']); assert.deepEqual(strangeLinks('FlexiFunnels.com has it', ''), []);
});

// ---------------------------------------------------------------- finding them again
function desk() {
  const db = emptyDb();
  db.campaign.lab = { id: 'lab', name: 'Five Day Maker Lab', created_at: '2026-12-31T10:00:00Z' };
  db.page.reg = { id: 'reg', campaign: 'lab', url: 'https://sb.flexifunnels.com/maker-live', kind: 'register' };
  db.read.reg = { id: 'reg', url: 'https://sb.flexifunnels.com/maker-live', title: 'Make your first product', facts: [], blocks: [{ h: 1, t: 'Make your first product' }], links: [{ text: 'Book my seat', url: 'https://sb.flexifunnels.com/checkout?id=77' }, { text: 'Privacy', url: 'https://official.flexifunnels.com/privacy-policy' }, { text: 'Mail', url: 'mailto:x@y.z' }] };
  const add = (id, title, day, links, more = {}) => { db.session[id] = { id, campaign: 'lab', title, start: ist(day), minutes: 90, status: 'done' }; db.script[id] = { id, passages: [], host: [], asked: [], links, chat: { v: 2, messages: 9 }, ...more }; };
  add('d1', 'Maker Lab day 1', '01', [{ url: 'https://sb.flexifunnels.com/maker-special', t: 700, n: 3, by: 'team', label: '', title: 'AI Product Maker', about: 'Describe it and get a product' }, { url: 'https://sb.flexifunnels.com/worksheet-1', t: 90, n: 1, by: 'team', label: 'Worksheet for day 1' }]);
  add('d2', 'Maker Lab day 2', '02', [{ url: 'https://sb.flexifunnels.com/price-sheet', t: 800, n: 1, by: 'team', label: 'Price list bhar dijiye' }, { url: 'https://tools.example.ai/helper', t: 900, n: 2, by: 'chat', label: 'AI tool for thumbnails' }],
    { passages: [{ id: 0, t0: 780, t1: 830, text: 'ab chat mein ek link daal raha hoon jisse aap apna discount calculate kar sakte ho' }] });
  return db;
}
const finder = (db) => new Finder(notesOf(db, { now: NOW }), { now: NOW });
const sent = (db, q, opts) => finder(db).pick(q, opts).map((n, i) => noteLine(n, i + 1, db)).join('\n');

test('"the AI tool link from the live page, it was in the Zoom chat": the link is there, in any words', () => {
  const db = desk();
  for (const q of ['can you give me THE AI tool link given on the 5 day maker lab page (maker-live)\nit was given in the ctvtt file of zoom webinar chat', 'AI tool ka link bhej dijiye', 'sir wo product banane wala tool kahan milega', 'मुझे एआई टूल का लिंक नहीं मिला']) {
    assert.ok(wantsLink(q), q); const text = sent(db, q); assert.match(text, /\(link, posted in the chat of “Maker Lab day 1” on 1 Jan at 11:40\) AI Product Maker: https:\/\/sb\.flexifunnels\.com\/maker-special \(Describe it and get a product\)/, q);
    assert.equal(finder(db).links(q).find((n) => !n.loose).link, 'https://sb.flexifunnels.com/maker-special', `the first of ours for: ${q}`);
  }
  // no word of it matches: the AI still sees the newest links, and can tell from what they open
  assert.match(sent(db, 'link bhejo'), /maker-special[\s\S]*|price-sheet/); assert.ok(finder(db).links('xyz').length >= 5);
  // what Sir was saying when it was posted
  assert.equal(finder(db).links('discount calculate karne wala link')[0].link, 'https://sb.flexifunnels.com/price-sheet'); assert.match(sent(db, 'discount calculate karne wala link'), /Sir was saying just then: “.*discount calculate/);
  for (const q of ['refund milega kya', 'studio kitne mahine free hai', 'certificate milega?', 'kal ka session kitne baje hai']) assert.ok(!wantsLink(q), q);
});
test('the page they name doesn’t push the chat’s own links out of sight', () => {
  const db = desk(); db.read.reg.links = ['Terms & Conditions', 'Privacy Policy', 'Earnings Disclaimer', 'DPA', 'About us', 'Our story', 'Careers'].map((text) => ({ text, url: `https://official.flexifunnels.com/${text.toLowerCase().replace(/\W+/g, '-')}` }));
  for (let i = 0; i < 16; i++) db.script.d1.links.push({ url: `https://sb.flexifunnels.com/p${i}x`, t: 900 + i, n: 1, by: 'team', label: '', title: `Page ${i}` });
  const got = finder(db).pick('can you give me the link given on the maker live page? it was in the zoom webinar chat').filter((n) => n.type === 'link'); assert.ok(got.filter((n) => n.from === 'chat').length >= 10, `${got.filter((n) => n.from === 'chat').length} from the chat`); assert.ok(got.filter((n) => n.small).length === 0, 'terms and privacy only when asked for');
  assert.equal(finder(db).links('earnings disclaimer link')[0].link, 'https://official.flexifunnels.com/earnings-disclaimer');
});
test('buttons and links on a page can be asked for, and so can the page itself', () => {
  const db = desk(); const first = (q) => finder(db).links(q)[0].link;
  assert.equal(first('book my seat link'), 'https://sb.flexifunnels.com/checkout?id=77'); assert.equal(first('maker live page ka link'), 'https://sb.flexifunnels.com/maker-live'); assert.equal(first('privacy policy link'), 'https://official.flexifunnels.com/privacy-policy');
  assert.match(sent(db, 'book my seat link'), /\(link, a button or link on the page “Make your first product”\) Book my seat: https:\/\/sb\.flexifunnels\.com\/checkout\?id=77/); assert.ok(!/mailto/.test(JSON.stringify(linkBook(db))));
  db.page.reg.hidden = true; assert.ok(!finder(db).links('book my seat').some((n) => /checkout/.test(n.link)), 'a page that was removed takes its links along');
});
test('one link, known from many places, is one link with all its names', () => {
  const db = desk(); const url = 'https://sb.flexifunnels.com/maker-special';
  db.script.d2.links.push({ url: `${url}/?utm_source=zoom`, t: 60, n: 1, by: 'team', label: 'Kal wala tool' }); db.brief.lab = { id: 'lab', links: [{ label: 'The product maker', url, src: [] }] };
  db.update.u = { id: 'u', campaign: 'lab', kind: 'team', text: `Product maker abhi yahan hai: ${url}`, by: 'Isha', at: ist('04') }; db.heard.d1 = { id: 'd1', about: [], points: [{ t: 700, k: 'link', text: `Everyone can try the product maker for a week at ${url}.` }] };
  const all = linkBook(db).filter((e) => e.key === 'sb.flexifunnels.com/maker-special'); assert.equal(all.length, 1); assert.deepEqual(all[0].names, ['Product maker abhi yahan hai', 'The product maker', 'Kal wala tool', 'Everyone can try the product maker for a week at']);
  const n = finder(db).links('product maker')[0]; assert.equal(n.origin, 'senior'); assert.match(noteLine(n, 1, db), /^\[1\] \(link, shared by Isha on 4 Jan\) Product maker abhi yahan hai/); assert.equal(n.places, 2);
  assert.equal(finder(db).pick('product maker ka link').filter((x) => x.type === 'link' && /maker-special/.test(x.link)).length, 1);
});
test('a link from someone the desk doesn’t know is shown to the team, never sent by itself', () => {
  const db = desk(); const notes = finder(db).pick('thumbnail wala AI tool link'); const i = notes.findIndex((n) => /tools\.example/.test(n.link || '')) + 1; assert.ok(i > 0); assert.ok(notes[i - 1].loose); assert.match(noteLine(notes[i - 1], i, db), /by someone who may be an attendee/);
  const r = settle({ found: 'yes', reply: [{ t: 'Yeh raha tool: https://tools.example.ai/helper', s: [i] }], know: [], ask: '', links: [i], look: '' }, notes, 'q', { lang: 'hinglish', db });
  assert.equal(r.found, 'no'); assert.ok(r.held); assert.ok(!/tools\.example/.test(r.reply[0].t)); assert.match(r.reply[0].t, /^Hum yeh apni team se/); assert.deepEqual(r.links, [i]); assert.match(r.know[0], /someone who may be an attendee/);
  // the teammate looked at it and chose it
  const mine = withLink({ ...r, lang: 'hinglish', notes: Object.fromEntries(notes.map((n, k) => [k + 1, n])) }, i); assert.equal(mine.reply.map((x) => x.t).join(' '), 'Yeh raha link: https://tools.example.ai/helper'); assert.equal(mine.found, 'yes');
  // the team's own post of the same link makes it a known one
  db.update.u = { id: 'u', kind: 'team', text: 'Thumbnail tool: https://tools.example.ai/helper', by: 'Isha', at: ist('04') }; assert.ok(!finder(db).links('thumbnail')[0].loose);
});
test('a second look keeps what was useful and brings what wasn’t seen yet', () => {
  const db = desk(); for (let i = 0; i < 30; i++) db.script.d1.links.push({ url: `https://sb.flexifunnels.com/extra-${i}`, t: 1000 + i, n: 1, by: 'team', label: `Extra ${i}` });
  const f = finder(db); const one = f.pick('link chahiye'); const links = one.filter((n) => n.type === 'link'); assert.ok(links.length >= 10 && links.length <= 18, `${links.length} links`);
  const two = f.pick('worksheet link chahiye', { keep: [links[0]], skip: new Set(links.slice(1).map((n) => n.key)) }); assert.equal(two[0], links[0]); assert.ok(two.some((n) => /worksheet-1/.test(n.link || '')) || links.some((n) => /worksheet-1/.test(n.link))); assert.ok(!links.slice(1).some((n) => two.includes(n)));
});
test('the teammate reads names, never note numbers, and always has something to send', () => {
  const db = desk(); const notes = finder(db).links('product maker'); const t = (x) => unnumber(x, notes, db);
  assert.equal(t('Note 1 provides a link but it’s unclear if that’s the tool'), '“Maker Lab day 1” of 1 Jan provides a link but it’s unclear if that’s the tool'); assert.match(t('See notes 1 and 2.'), /^See “Maker Lab day 1” of 1 Jan/); assert.equal(t('Please note 2 payments are possible'), 'Please note 2 payments are possible'); assert.equal(t('No note has it [1]'), 'No note has it (“Maker Lab day 1” of 1 Jan)');
  const none = settle({ found: 'no', reply: [], know: [], ask: 'Which tool?', look: 'tool' }, notes, 'q', { lang: 'english', db }); assert.equal(none.reply[0].t, 'We’re checking this with our team and will reply to you here.');
  const md = settle({ found: 'yes', reply: [{ t: 'Here: [the maker](https://sb.flexifunnels.com/maker-special) [1]', s: [] }], know: [], ask: '' }, notes, 'q', { db }); assert.equal(md.reply[0].t, 'Here: the maker: https://sb.flexifunnels.com/maker-special'); assert.deepEqual(md.reply[0].s, [1], 'the sentence leads to the link’s own note');
  assert.equal(settle({ found: 'yes', reply: [{ t: 'https://elsewhere.test/x', s: [1] }], know: [] }, notes, 'q', { db }).found, 'no', 'a link that isn’t in the notes never goes out');
});
