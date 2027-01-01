// Reads English, Hindi (Devanagari) and Hinglish as one language, so "studio free me kitne mahine milega?"
// finds what Sir said as "स्टूडियो छह महीने फ्री" and what the page says as "6 months of free Studio access".

// ---------------------------------------------------------------- Devanagari → Latin
const CONS = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd',
  ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y',
  र: 'r', ल: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h', ळ: 'l',
};
const NUKTA = { क: 'q', ख: 'kh', ग: 'g', ज: 'z', ड: 'r', ढ: 'rh', फ: 'f' };
const VOWEL = { अ: 'a', आ: 'aa', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e' };
const SIGN = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
const DEVA = /[\u0900-\u097F]/;

function wordToLatin(word) {
  const ch = [...word.normalize('NFD')];
  const out = [];
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i];
    if (CONS[c]) {
      let base = CONS[c];
      let j = i + 1;
      if (ch[j] === '\u093C') { base = NUKTA[c] || base; j++; }
      if (ch[j] === '\u094D') { out.push([base, '']); i = j; } // joined to the next consonant
      else if (SIGN[ch[j]] !== undefined) { out.push([base, SIGN[ch[j]]]); i = j; }
      else { out.push([base, 'ə']); i = j - 1; } // the silent "a"
    } else if (VOWEL[c]) out.push(['', VOWEL[c]]);
    else if (c === '\u0902' || c === '\u0901') out.push(['n', '']);
    else if (c === '\u0903') out.push(['h', '']);
    else if (c >= '\u0966' && c <= '\u096F') out.push([String(c.charCodeAt(0) - 0x966), '']);
    else if (!DEVA.test(c)) out.push([c, '']);
  }
  // drop the silent "a" where Hindi speakers don't say it: at the end, and between two syllables
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i][1] !== 'ə') continue;
    const last = i === out.length - 1;
    const prev = out[i - 1];
    const next = out[i + 1];
    const silent = last ? out.length > 1 : !!(prev && prev[1] && next && next[1]);
    out[i] = [out[i][0], silent ? '' : 'a'];
  }
  return out.map((p) => p.join('')).join('');
}

// English words as Hindi captions usually spell them
const LOAN = Object.entries({
  agent: 'एजेंट एजेन्ट एजन्ट एजंट एजेंट्स एजेंटस', webinar: 'वेबिनार वेबीनार', bonus: 'बोनस बोनसेस बोनसिस', free: 'फ्री',
  month: 'मंथ मन्थ मंथ्स महीना महीने महिना महिने महीनों माह', access: 'एक्सेस एक्सस', replay: 'रिप्ले रिपले रीप्ले रिप्लेय',
  recording: 'रिकॉर्डिंग रेकॉर्डिंग रिकार्डिंग', link: 'लिंक लिन्क', chat: 'चैट चेट', session: 'सेशन सैशन सेसन', payment: 'पेमेंट पेमेन्ट',
  refund: 'रिफंड रिफण्ड रीफंड', offer: 'ऑफर ऑफ़र ओफर', price: 'प्राइस प्राईस प्राइसिंग', course: 'कोर्स', certificate: 'सर्टिफिकेट सर्टीफिकेट',
  credit: 'क्रेडिट क्रेडिट्स', template: 'टेम्पलेट टेम्प्लेट टेंपलेट', website: 'वेबसाइट वेबसाईट', funnel: 'फनल फ़नल फनल्स', lakh: 'लाख',
  crore: 'करोड़ करोड', rupees: 'रुपये रुपए रूपये रुपया', plan: 'प्लान', lifetime: 'लाइफटाइम लाईफटाइम', discount: 'डिस्काउंट',
  coupon: 'कूपन', group: 'ग्रुप', whatsapp: 'व्हाट्सएप व्हाट्सऐप वॉट्सऐप वाट्सएप', telegram: 'टेलीग्राम', email: 'ईमेल', login: 'लॉगिन लॉगइन',
  password: 'पासवर्ड', support: 'सपोर्ट', demo: 'डेमो', tool: 'टूल टूल्स', ai: 'एआई एआइ', attend: 'अटेंड अटेन्ड', eligible: 'एलिजिबल एलिजीबल',
  eligibility: 'एलिजिबिलिटी', refer: 'रेफर रिफर', referral: 'रेफरल रिफरल', workshop: 'वर्कशॉप', challenge: 'चैलेंज चैलेन्ज', business: 'बिजनेस बिज़नेस बिजनस',
  customer: 'कस्टमर', ticket: 'टिकट', date: 'डेट', time: 'टाइम टाईम', register: 'रजिस्टर', registration: 'रजिस्ट्रेशन', batch: 'बैच',
  deadline: 'डेडलाइन', token: 'टोकन', emi: 'ईएमआई', invoice: 'इनवॉइस', gst: 'जीएसटी', zoom: 'ज़ूम जूम', video: 'वीडियो विडियो', upgrade: 'अपग्रेड',
  domain: 'डोमेन', checkout: 'चेकआउट', order: 'ऑर्डर', today: 'आज', tomorrow: 'कल', live: 'लाइव', page: 'पेज', app: 'ऐप एप', phone: 'फोन फ़ोन',
  number: 'नंबर नम्बर', call: 'कॉल', mentor: 'मेंटर', team: 'टीम', software: 'सॉफ्टवेयर', training: 'ट्रेनिंग', studio: 'स्टूडियो', community: 'कम्युनिटी',
}).reduce((m, [en, hi]) => { hi.split(' ').forEach((w) => m.set(w.normalize('NFC'), en)); return m; }, new Map());

export function toLatin(text) {
  return String(text || '').replace(/[\u0900-\u097F]+/g, (w) => LOAN.get(w.normalize('NFC')) || wordToLatin(w));
}

// ---------------------------------------------------------------- words → search keys
const STOP = new Set((
  'a an the is are was were be been am of to in on at for from by with and or but if then than that this these those it its as so do does did ' +
  'i me my we our you your he she they them his her their what which who whom will would can could should shall may might have has had not no yes ok okay ' +
  'sir maam madam hello hi hey dear please pls plz thanks thank ji haan han nahi nahin nhi ' +
  'hai hain ho hu hun hoon tha thi the ka ki ke ko se me mein mai main par pe per aur ya toh to bhi hi kya kyu kyun ye yeh wo woh vo voh ' +
  'mera meri mere mujhe muje mujhko aap aapka aapki aapke apna apni apne hum humko hume hamara humara raha rahi rahe kar karo karna karke kiya kiye ' +
  'hoga hogi honge gaya gayi gaye wala wali wale jo jab tab ab abhi kuch koi ek bas sirf like just about there here any some also get got'
).split(' '));

// Different words customers and Sir use for the same thing. Left side = the key they all share.
const SAME = {
  '#price': 'price prices pricing cost costs fee fees charge charges amount rate kitna kitne kitni paisa paise daam rupees rs inr keemat kimat',
  '#refund': 'refund refunds refunded moneyback wapas wapis vapas vapis return cancel cancellation cancelled guarantee',
  '#replay': 'replay replays recording recordings recorded record missed miss dobara repeat',
  '#when': 'when kab date dates time timing timings schedule scheduled baje din tarikh',
  '#join': 'join joining link links register registration registered enroll enrol signup kaise',
  '#bonus': 'bonus bonuses gift gifts goodies freebie',
  '#free': 'free muft muphat complimentary',
  '#month': 'month months monthly mahina mahine mahino mahinon',
  '#eligible': 'eligible eligibility qualify kisko kise attend attended attendance attendee attendees',
  '#get': 'milega milegi milenge milna mila mile mili receive received',
  '#certificate': 'certificate certificates certification',
  '#emi': 'emi installment installments instalment kist kisht kishto split',
  '#credit': 'credit credits token tokens',
  '#agent': 'agent agents employee employees flexiagent',
  '#refer': 'refer refers referral referrals referred invite invited dost friend friends',
  '#access': 'access login activate activated activation unlock locked',
  '#invoice': 'invoice bill gst receipt',
  '#course': 'course courses training trainings class classes',
  '#support': 'support help helpline contact ticket madad',
  '#last': 'deadline last expire expires expiry valid validity ends ending akhri aakhri tak',
  '#pay': 'pay paid payment payments payed upi card bhugtan',
};
const FAINT = new Set(['#get']); // said in almost every question, so it barely counts
const DAYWORD = new Set('aaj kal parso parson today tomorrow tonight yesterday'.split(' '));
const SHARED = new Map(Object.entries(SAME).flatMap(([k, v]) => v.split(' ').map((w) => [w, k])));

// one spelling for the many ways Hinglish is typed: mujhe/muje, wapas/vapas, milegaa/milega
function fold(word) {
  let w = word.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  w = w.replace(/ph/g, 'f').replace(/w/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/x/g, 'ks')
    .replace(/chh/g, 'ch').replace(/sh/g, 's').replace(/([kgtdbj])h/g, '$1')
    .replace(/aa+/g, 'a').replace(/ee+/g, 'i').replace(/oo+/g, 'u').replace(/ii+/g, 'i').replace(/uu+/g, 'u')
    .replace(/([a-z])\1+/g, '$1').replace(/y(?=[aeiou])/g, 'y');
  return w;
}
const bones = (w) => w[0] + w.slice(1).replace(/[aeiouy]/g, '');
const stem = (w) => (w.length > 4 ? w.replace(/(ations?|ings?|ed|es|s)$/, '') : w);

// Search keys for a text: [key, weight]
export function keys(text) {
  const out = [];
  const latin = toLatin(text).toLowerCase().replace(/[’']/g, '').replace(/₹|rs\.?(?=\s?\d)/g, ' rupees ')
    .replace(/\bkitn[aei]\s+(?=baje|time|ma?hin|month|din\b|day|ghant|hour|log\b|people|bar\b|baar\b)/g, ''); // "kitne baje" asks for a time, not a price
  for (const raw of latin.match(/[a-z]+|\d+(?:[.,]\d+)*/g) || []) {
    if (/\d/.test(raw)) { out.push([raw.replace(/,/g, ''), 1]); continue; }
    if (raw.length < 2 || STOP.has(raw)) {
      if (SHARED.has(raw)) out.push([SHARED.get(raw), 0.7]);
      continue;
    }
    const shared = SHARED.get(raw);
    if (FAINT.has(shared)) { out.push([shared, 0.2]); continue; }
    if (DAYWORD.has(raw)) { out.push(['#when', 0.6]); continue; }
    if (shared) out.push([shared, 1]);
    const f = stem(fold(raw));
    if (f.length > 1) out.push([f, shared ? 0.6 : 1]);
    const b = bones(f);
    if (b.length > 2) out.push(['~' + b, 0.35]);
  }
  return out;
}

// What a text is about: one key per word, without spelling variants
export const topics = (text) => new Set(keys(String(text || '').replace(/https?:\S+/g, ' ')).filter(([k, w]) => k[0] !== '~' && w !== 0.6 && !FAINT.has(k)).map(([k]) => k));

// ---------------------------------------------------------------- which language is this?
const HINGLISH = new Set((
  'hai hain hu hoon ho hoga hogi honge tha thi kya kyu kyun kaise kaisa kaisi kab kahan kaha kitna kitni kitne kaun nahi nahin nhi haan han ji bhai ' +
  'mujhe muje mera meri mere mujhko humko hum aap aapka aapki aapke apna apni apne karo karna karni karne kar karu karun kiya kiye diya dijiye batao ' +
  'bataiye btao bata samajh samjha chahiye chaiye milega milegi milenge milna mila sakta sakte sakti raha rahi rahe wala wali wale abhi bhi toh lekin magar ' +
  'kuch sab paisa paise mein mai yaha yahan waha wahan agar phir fir accha acha theek thik bahut zyada jyada liye lie wo woh ye yeh ko se ka ki ke krna kro ' +
  'krdo plz bataye sirf wapas gaya gayi hua hui huye aaya aayi bola bole boli kal aaj'
).split(' '));

export function detectLang(text) {
  const t = String(text || '');
  const deva = (t.match(/[\u0900-\u097F]/g) || []).length;
  const latin = (t.match(/[a-z]/gi) || []).length;
  if (deva > 3 && deva >= latin * 0.4) return 'hindi';
  const words = t.toLowerCase().match(/[a-z]+/g) || [];
  if (!words.length) return deva ? 'hindi' : 'english';
  const hits = words.filter((w) => HINGLISH.has(w)).length;
  return hits >= 2 || (hits === 1 && words.length <= 5) ? 'hinglish' : 'english';
}
// How much of a text is Hindi, in either script, 0 to 1
export function hindiShare(text) {
  const t = String(text || ''); const deva = (t.match(/[\u0900-\u097F]+/g) || []).length; const latin = t.toLowerCase().match(/[a-z]+/g) || [];
  const all = deva + latin.length;
  return all ? (deva + latin.filter((w) => HINGLISH.has(w)).length) / all : 0;
}
export const LANG_NAME = { english: 'English', hindi: 'Hindi', hinglish: 'Hinglish' };

// ---------------------------------------------------------------- small helpers
export const squash = (t) => String(t ?? '').replace(/[ \t\u00a0\u200b]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
export const clip = (t, n) => { const s = squash(t); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };

// Roughly how many AI tokens a text costs (Devanagari costs more per letter)
export function tokensOf(text) {
  const t = String(text || '');
  const deva = (t.match(/[\u0900-\u097F]/g) || []).length;
  return Math.ceil(deva / 2.4 + (t.length - deva) / 3.7);
}

// How alike two questions are, 0–1, whatever language they are in
export function likeness(a, b) {
  const A = new Map(); const B = new Map();
  for (const [k, w] of keys(a)) if (k[0] !== '~') A.set(k, Math.max(w, A.get(k) || 0));
  for (const [k, w] of keys(b)) if (k[0] !== '~') B.set(k, Math.max(w, B.get(k) || 0));
  if (!A.size || !B.size) return 0;
  let shared = 0; let total = 0;
  for (const [k, w] of A) { total += w; if (B.has(k)) shared += w; }
  for (const w of B.values()) total += w;
  return (2 * shared) / total;
}

export function clock(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
}
