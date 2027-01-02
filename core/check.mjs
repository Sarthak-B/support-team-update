// Keeps the AI honest: a number or a link that none of the notes contain never goes out unnoticed.
import { bareLink, linksIn } from './links.mjs';

const WORD = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पाँच': 5, 'पांच': 5, 'छह': 6, chhe: 6, chhah: 6, 'सात': 7, 'दस': 10,
};

export function numbersIn(text) {
  const t = String(text || '').replace(/https?:\/\/\S+/g, ' ').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/(\d),(?=\d)/g, '$1');
  return new Set((t.match(/\d+(?:\.\d+)?/g) || []).map((m) => String(parseFloat(m))));
}

// true when every number in `text` also appears in `facts`, as a digit or as a word
export function backed(text, facts) {
  const have = numbersIn(facts);
  for (const w of String(facts).toLowerCase().match(/[a-z\u0900-\u097F]+/g) || []) if (WORD[w]) have.add(String(WORD[w]));
  for (const n of numbersIn(text)) if (!have.has(n) && !/^20[23]\d$/.test(n)) return false;
  return true;
}

export function strangeLinks(text, facts) {
  const same = (u) => bareLink(u).toLowerCase(); const ok = new Set(linksIn(facts).map(same));
  return linksIn(text).filter((u) => !ok.has(same(u)) && (String(text).includes(u) || /^https?:\/\/[^/]+\/./.test(u))); // a brand name such as "Example.com" isn't a link
}
