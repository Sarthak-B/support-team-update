// Brings the closed captions and the chat of every new webinar recording from Zoom's cloud.
// Uses Zoom's own API with a Server-to-Server OAuth app, so no browser and no saved login that can expire.
import { parseVtt, parseChat, passages } from '../core/captions.mjs';
import { when, DAY } from '../core/records.mjs';

export const SCOPES = ['cloud_recording:read:list_user_recordings:admin', 'cloud_recording:read:list_recording_files:admin', 'user:read:list_users:admin'];
const WEBINAR = new Set([5, 6, 9]);

export class ZoomError extends Error {
  constructor(message, hint = '', kind = 'zoom') { super(message); this.hint = hint; this.kind = kind; this.expected = true; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = (k) => (process.env[k] || '').trim();
const AUTH = env('ZOOM_AUTH_URL') || 'https://zoom.us/oauth/token';
const API = env('ZOOM_API_URL') || 'https://api.zoom.us/v2';
export const zoomReady = () => !!(env('ZOOM_ACCOUNT_ID') && env('ZOOM_CLIENT_ID') && env('ZOOM_CLIENT_SECRET'));

const reach = (...a) => fetch(...a).catch(() => { throw new ZoomError('Zoom couldn’t be reached.', 'The agent tries again by itself.', 'zoom-down'); });

export async function zoomToken() {
  const res = await reach(`${AUTH}?grant_type=account_credentials&account_id=${encodeURIComponent(env('ZOOM_ACCOUNT_ID'))}`, {
    method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${env('ZOOM_CLIENT_ID')}:${env('ZOOM_CLIENT_SECRET')}`).toString('base64')}` },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    const why = `${j.reason || j.error || res.status}`;
    throw new ZoomError('Zoom didn’t accept the app’s details.', /client/i.test(why) ? 'The Client ID or Client Secret is wrong. Copy both again from the app in Zoom’s Marketplace.'
      : /disabled|activat/i.test(why) ? 'The app is switched off. Open it in Zoom’s Marketplace and press Activate.' : 'Check the Account ID, and that the app is a Server-to-Server OAuth app and is activated.', 'zoom-key');
  }
  return j.access_token;
}

async function api(path, token) {
  for (let i = 0; i < 5; i++) {
    const res = await reach(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 429) { await sleep((Number(res.headers.get('retry-after')) || 2 ** i) * 1000); continue; }
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j;
    const need = String(j.message || '').match(/scopes?:\s*\[([^\]]+)\]/i)?.[1];
    if (need) {
      const add = need.split(',').map((s) => s.trim()).filter((s) => s.endsWith(':admin'))[0] || need;
      throw new ZoomError('The Zoom app is missing a permission.', `In Zoom’s Marketplace, open the app, go to Scopes and add ${add}`, 'zoom-scope');
    }
    if (res.status === 404) throw new ZoomError('Zoom doesn’t know this account.', 'Check the host’s email address.', 'zoom-host');
    if (res.status === 401) throw new ZoomError('Zoom refused the request.', 'Save the Zoom details again in Admin.', 'zoom-key');
    if (res.status < 500) throw new ZoomError(`Zoom answered: ${j.message || res.status}`);
    await sleep(1500 * (i + 1));
  }
  throw new ZoomError('Zoom isn’t answering right now.', 'The agent tries again by itself.', 'zoom-down');
}

export async function zoomHosts(token) {
  const out = []; let next = '';
  do {
    const j = await api(`/users?status=active&page_size=300${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`, token);
    out.push(...(j.users || []).map((u) => u.email)); next = j.next_page_token;
  } while (next);
  return out;
}

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
export async function recordings(host, token, days) {
  const out = []; const end = Date.now() + DAY;
  for (let to = end; to > end - days * DAY; to -= 28 * DAY) {
    const from = Math.max(end - days * DAY, to - 28 * DAY); let next = '';
    do {
      const j = await api(`/users/${encodeURIComponent(host)}/recordings?from=${ymd(from)}&to=${ymd(to)}&page_size=300${next ? `&next_page_token=${encodeURIComponent(next)}` : ''}`, token);
      out.push(...(j.meetings || []).map((m) => ({ ...m, host })));
      next = j.next_page_token;
    } while (next);
  }
  return [...new Map(out.map((m) => [m.uuid, m])).values()];
}

const words = (t) => String(t || '').split(/[,\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
// Webinars only, unless the admin names other meetings. Team meetings on the same account are never touched.
export function wanted(m, z = {}) {
  const topic = String(m.topic || '').toLowerCase();
  if (words(z.skip).some((w) => topic.includes(w))) return false;
  if ((m.duration || 0) < (z.min_minutes ?? 20)) return false;
  return WEBINAR.has(Number(m.type)) || words(z.topics).some((w) => topic.includes(w));
}

const has = (m, t) => (m.recording_files || []).some((f) => f.file_type === t);
// Captions come a few hours after the recording. If the agent can listen for itself, it doesn't wait a day and a half for them.
export function captionsPending(m, ears = false) {
  const age = Date.now() - (when(m.start_time) + (m.duration || 0) * 60000); const files = m.recording_files || [];
  if (files.some((f) => f.status && f.status !== 'completed') && age < 1.5 * DAY) return true;
  return !has(m, 'TRANSCRIPT') && !has(m, 'CC') && age < (ears && (has(m, 'M4A') || has(m, 'MP4')) ? DAY / 4 : 1.5 * DAY);
}

async function download(url, token) {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'follow' });
    const text = await res.text();
    if (res.ok && !/^\s*<(!doctype|html)/i.test(text)) return text;
    if (res.status === 401 || res.status === 403) throw new ZoomError('Zoom didn’t let the agent download the captions.', 'In Zoom, the app’s admin needs the role permission “View the recording content”.', 'zoom-download');
    await sleep(1500 * (i + 1));
  }
  throw new ZoomError('The captions didn’t download from Zoom.', 'The agent tries again by itself.', 'zoom-down');
}

// A recording that was paused comes in parts, each starting at 0:00. They are put back on one clock.
// The chat comes back message by message; it is split into what the team posted and what people asked before anything is kept.
export async function fetchScript(m, token) {
  const files = m.recording_files || [];
  const t0 = Math.min(...files.map((f) => when(f.recording_start)).filter(Boolean), when(m.start_time) || Infinity);
  const offset = (f) => Math.max(0, ((when(f.recording_start) || t0) - t0) / 1000);
  const read = async (type, parse) => {
    const out = [];
    for (const f of files.filter((x) => x.file_type === type && x.download_url)) {
      const add = offset(f);
      for (const c of parse(await download(f.download_url, token))) out.push('t0' in c ? { ...c, t0: c.t0 + add, t1: c.t1 + add } : { ...c, t: c.fromClock ? c.t : c.t + add });
    }
    return out;
  };
  const size = (c) => c.reduce((n, x) => n + x.text.length, 0);
  const spoken = has(m, 'TRANSCRIPT') ? await read('TRANSCRIPT', parseVtt) : [];
  const cc = has(m, 'CC') && size(spoken) < 2000 ? await read('CC', parseVtt) : [];
  const cues = (size(cc) > size(spoken) ? cc : spoken).sort((a, b) => a.t0 - b.t0);
  const chat = has(m, 'CHAT') ? (await read('CHAT', parseChat)).sort((a, b) => a.t - b.t) : [];
  return { cues, chat, passages: passages(cues), source: cues.length ? (cues === cc || size(cc) > size(spoken) ? 'closed captions' : 'transcript') : '' };
}
