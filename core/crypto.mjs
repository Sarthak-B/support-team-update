// Locks and unlocks everything the desk saves. Runs the same in the browser and on GitHub's machines.
//
// The repo is public, so nothing readable is ever committed:
//   * every record is gzip + AES-256-GCM with the desk's data key (a random 32-byte key)
//   * the data key, the GitHub key and the Groq key sit in access.json, locked with the team passcode
//     (PBKDF2-SHA256, 600,000 rounds)
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = globalThis.crypto.subtle;

export const ROUNDS = 600000;
export const MIN_PASSCODE = 12;

export function b64u(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64u(text) {
  const t = String(text).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const bin = atob(t + '==='.slice((t.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

async function through(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}
const gzip = (b) => through(b, new CompressionStream('gzip'));
const gunzip = (b) => through(b, new DecompressionStream('gzip'));

export const newDataKey = () => b64u(randomBytes(32));

export async function importDataKey(raw) {
  const bytes = unb64u(raw);
  if (bytes.length !== 32) throw new Error('The data key is not valid.');
  return subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// label ties a locked record to its place, so one record can't be swapped for another
export async function seal(key, label, value) {
  const iv = randomBytes(12);
  const plain = await gzip(enc.encode(JSON.stringify(value)));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(label) }, key, plain);
  return { v: 1, iv: b64u(iv), ct: b64u(new Uint8Array(ct)) };
}

export async function unseal(key, label, env) {
  if (!env || env.v !== 1 || !env.iv || !env.ct) throw new Error('This record is not in a format the desk knows.');
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv: unb64u(env.iv), additionalData: enc.encode(label) }, key, unb64u(env.ct),
  );
  return JSON.parse(dec.decode(await gunzip(new Uint8Array(plain))));
}

// Typed passcodes ignore spaces, dashes and capitals, so "7KQ4-M9TX" and "7kq4 m9tx" are the same.
export const cleanPasscode = (p) => String(p || '').toLowerCase().replace(/[\s-]+/g, '');

async function passcodeKey(passcode, salt, iter) {
  const base = await subtle.importKey('raw', enc.encode(cleanPasscode(passcode)), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function lockWithPasscode(passcode, value, iter = ROUNDS) {
  if (cleanPasscode(passcode).length < MIN_PASSCODE) throw new Error(`Use at least ${MIN_PASSCODE} characters.`);
  const salt = randomBytes(16);
  const env = await seal(await passcodeKey(passcode, salt, iter), 'access', value);
  return { ...env, kdf: 'PBKDF2-SHA256', iter, salt: b64u(salt) };
}

export async function unlockWithPasscode(passcode, env) {
  const key = await passcodeKey(passcode, unb64u(env.salt), env.iter);
  try {
    return await unseal(key, 'access', env);
  } catch {
    throw new Error('That passcode didn’t open the desk.');
  }
}

// 16 characters without look-alikes (no 0/O, 1/I/L): about 79 bits, far beyond guessing
export function suggestPasscode() {
  const set = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  let out = '';
  while (out.length < 16) {
    for (const b of randomBytes(24)) if (b < 248 && out.length < 16) out += set[b % 31];
  }
  return out.match(/.{4}/g).join('-');
}

// A one-way fingerprint for the admin passcode. It lives inside an encrypted record.
export async function passcodePrint(passcode, salt = b64u(randomBytes(16)), iter = ROUNDS) {
  const base = await subtle.importKey('raw', enc.encode(cleanPasscode(passcode)), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64u(salt), iterations: iter }, base, 256);
  return { salt, iter, hash: b64u(new Uint8Array(bits)) };
}
export async function passcodeMatches(passcode, print) {
  if (!print?.salt) return false;
  return (await passcodePrint(passcode, print.salt, print.iter)).hash === print.hash;
}

export const newId = (n = 10) => {
  const set = 'abcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(n), (b) => set[b % 32]).join('');
};
