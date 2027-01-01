// Groq client for the browser and for GitHub's machines. Groq's free plan is small (each model has its own
// limits a minute and a day), so when one model is used up the next one takes over.
export const GROQ_URL = globalThis.process?.env?.GROQ_URL || 'https://api.groq.com/openai/v1';
export const GROQ_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];

export class AiError extends Error {
  constructor(message, kind, extra = {}) { super(message); this.kind = kind; Object.assign(this, extra); }
}

const cooling = new Map(); // model → time it may be used again
const noReasoning = new Set(); // models that refused the reasoning setting
export const resetCooling = () => { cooling.clear(); noReasoning.clear(); };

// "Please try again in 7.66s" / "in 12m3.5s" / "in 1h2m"
export function waitFrom(text, header) {
  const h = Number(header);
  if (h > 0) return h * 1000;
  const m = String(text || '').match(/try again in\s+(?:(\d+)h)?\s*(?:(\d+)m(?!s))?\s*(?:([\d.]+)s)?\s*(?:([\d.]+)ms)?/i);
  const ms = m ? ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 + (+m[4] || 0) : 0;
  return ms || 60000;
}

export function readJson(text) {
  const t = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*```(?:json)?|```\s*$/g, '').trim();
  try { return JSON.parse(t); } catch { /* look for the object inside */ }
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* not JSON */ } }
  return null;
}

function tuned(model) {
  if (noReasoning.has(model)) return {};
  if (/gpt-oss/.test(model)) return { reasoning_effort: 'low', include_reasoning: false };
  if (/qwen/.test(model)) return { reasoning_effort: 'none' };
  return {};
}

const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(new AiError('Stopped', 'stopped')); }, { once: true });
});

export async function groqJson({
  key, system, prompt, maxOut = 900, temperature = 0.3, models = GROQ_MODELS, signal, wait = false, onNote = () => {}, fetchFn,
}) {
  if (!key) throw new AiError('Groq isn’t connected yet.', 'no-key');
  const call = fetchFn || ((...a) => fetch(...a));
  const started = Date.now();
  let lastProblem = '';
  for (let round = 0; round < (wait ? 40 : 2); round++) {
    for (const model of models) {
      if ((cooling.get(model) || 0) > Date.now()) continue;
      let plain = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const body = {
          model, temperature, max_completion_tokens: maxOut, ...tuned(model),
          messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
          ...(plain ? {} : { response_format: { type: 'json_object' } }),
        };
        let res; let text;
        try {
          res = await call(`${GROQ_URL}/chat/completions`, {
            method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body),
          });
          text = await res.text();
        } catch (e) {
          if (signal?.aborted) throw new AiError('Stopped', 'stopped');
          lastProblem = 'Groq didn’t answer. Check the internet connection.';
          if (attempt < 1) { await sleep(900, signal); continue; }
          break;
        }
        if (res.ok) {
          const j = readJson(text);
          const out = readJson(j?.choices?.[0]?.message?.content);
          if (out) {
            return {
              data: out, model, ms: Date.now() - started, tokens: j.usage?.total_tokens || 0,
              left: Number(res.headers?.get?.('x-ratelimit-remaining-requests') ?? NaN),
            };
          }
          lastProblem = 'The AI’s reply couldn’t be read.';
          plain = attempt > 0;
          continue;
        }
        if (res.status === 401) throw new AiError('Groq didn’t accept the key. Paste a new one in Admin.', 'bad-key');
        if (res.status === 413 || /request too large|reduce your message size|context_length/i.test(text)) {
          throw new AiError('That was too much text for one Groq request.', 'too-large');
        }
        if (res.status === 429) {
          const ms = waitFrom(text, res.headers?.get?.('retry-after'));
          cooling.set(model, Date.now() + ms);
          lastProblem = 'Groq’s free limit is used up for the moment.';
          onNote(`${model.split('/').pop()} is at its limit for ${Math.ceil(ms / 1000)}s`);
          break;
        }
        if (res.status === 400 && /reasoning/i.test(text) && !noReasoning.has(model)) { noReasoning.add(model); continue; }
        if (res.status === 400 && /json_validate_failed|failed_generation/i.test(text)) {
          const saved = readJson(readJson(text)?.error?.failed_generation);
          if (saved) return { data: saved, model, ms: Date.now() - started, tokens: 0, left: NaN };
          plain = true; continue;
        }
        if (res.status === 404 || /decommissioned|does not exist|not supported/i.test(text)) { cooling.set(model, Date.now() + 86400000); break; }
        lastProblem = `Groq answered with an error (${res.status}).`;
        if (res.status >= 500 && attempt < 2) { await sleep(1200 * (attempt + 1), signal); continue; }
        break;
      }
    }
    const next = Math.min(...models.map((m) => cooling.get(m) || 0));
    const ms = Math.max(0, next - Date.now());
    if (!wait) {
      if (ms > 0) throw new AiError(lastProblem || 'Groq’s free limit is used up for the moment.', 'limit', { wait: Math.ceil(ms / 1000) });
      if (round) break;
      continue;
    }
    if (ms > 15 * 60000) throw new AiError('Groq’s free limit for today is used up.', 'limit', { wait: Math.ceil(ms / 1000) });
    await sleep(Math.max(ms + 400, 1500), signal);
  }
  throw new AiError(lastProblem || 'Groq didn’t answer.', 'down');
}

export async function checkGroqKey(key, fetchFn) {
  const call = fetchFn || ((...a) => fetch(...a));
  const res = await call(`${GROQ_URL}/models`, { headers: { Authorization: `Bearer ${key}` } });
  if (res.status === 401) throw new AiError('Groq didn’t accept this key.', 'bad-key');
  if (!res.ok) throw new AiError(`Groq answered with an error (${res.status}).`, 'down');
  const ids = ((await res.json()).data || []).map((m) => m.id);
  const models = GROQ_MODELS.filter((m) => ids.includes(m));
  return models.length ? models : ids.filter((m) => /gpt-oss|qwen|llama|kimi/i.test(m) && !/guard|whisper|tts/i.test(m)).slice(0, 3);
}
