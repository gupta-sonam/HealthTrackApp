// Optional AI food recognition (photo and/or description) with a choice of provider.
// API keys are stored only on the user's device (localStorage) and sent directly to the chosen provider.

export const PROVIDERS = {
  anthropic: {
    label: 'Claude (Anthropic)',
    keyHint: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    def: 'claude-opus-5-5',
    models: [
      ['claude-opus-5-5', 'Claude Opus 5.5 — most accurate'],
      ['claude-sonnet-5-5', 'Claude Sonnet 5.5 — balanced'],
      ['claude-haiku-5-5', 'Claude Haiku 5.5 — fastest, lowest cost'],
    ],
    fixedModels: true,
  },
  openai: {
    label: 'OpenAI (ChatGPT)',
    keyHint: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    def: 'gpt-5-mini',
    models: [['gpt-5-mini'], ['gpt-5'], ['gpt-4.1-mini'], ['gpt-4o']],
  },
  gemini: {
    label: 'Google Gemini',
    keyHint: 'AIza…',
    keyUrl: 'https://aistudio.google.com/apikey',
    def: 'gemini-2.5-flash',
    models: [['gemini-2.5-flash'], ['gemini-2.5-pro'], ['gemini-2.5-flash-lite']],
  },
  openrouter: {
    label: 'OpenRouter (hundreds of models)',
    keyHint: 'sk-or-…',
    keyUrl: 'https://openrouter.ai/keys',
    def: 'google/gemini-2.5-flash',
    models: [['google/gemini-2.5-flash'], ['openai/gpt-4o-mini'], ['meta-llama/llama-4-maverick'], ['qwen/qwen2.5-vl-72b-instruct']],
  },
  custom: {
    label: 'Custom / local (OpenAI-compatible)',
    keyHint: 'optional',
    keyOptional: true,
    needsUrl: true,
    urlHint: 'http://localhost:11434/v1',
    def: 'llama3.2-vision',
    models: [['llama3.2-vision'], ['qwen2.5vl'], ['llava'], ['gemma3']],
  },
};

/** Resolve the active provider config from app settings. */
export function aiConfig(st) {
  const provider = PROVIDERS[st.provider] ? st.provider : 'anthropic';
  const p = PROVIDERS[provider];
  return {
    provider,
    label: p.label,
    apiKey: (st.keys?.[provider] || '').trim(),
    model: (st.models?.[provider] || '').trim() || p.def,
    baseUrl: (st.baseUrl || '').trim().replace(/\/+$/, ''),
  };
}

/** True if the active provider has what it needs (a key, or a URL for custom). */
export function aiReady(st) {
  const c = aiConfig(st);
  return c.provider === 'custom' ? !!c.baseUrl : !!c.apiKey;
}

// ---------------------------------------------------------------------
// Shared prompt + schema
// ---------------------------------------------------------------------
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'notes'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'quantity', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'confidence'],
        properties: {
          name: { type: 'string' },
          quantity: { type: 'string' },
          kcal: { type: 'number' },
          protein_g: { type: 'number' },
          carbs_g: { type: 'number' },
          fat_g: { type: 'number' },
          confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
      },
    },
    notes: { type: 'string' },
  },
};

const SYSTEM = `You are a nutrition estimator inside a calorie-tracking app. Identify each distinct food or drink and estimate its portion, calories and macros.
- Use the user's description to correct or refine what you see in the photo (e.g. portion sizes, cooking oil, brand).
- Be realistic about portions and hidden calories (oil, ghee, butter, sugar, dressings). Indian home-style dishes are common.
- Quantity should be human-friendly, e.g. "2 rotis (~80 g)" or "1 bowl (~200 g)".
- If nothing edible is present, return an empty items array and explain in notes.
- Keep notes to one short sentence (tips or assumptions).`;

// Extra guidance for providers/models that may not enforce the schema strictly.
const JSON_HINT = `

Reply with JSON only (no markdown), in exactly this shape:
{"items":[{"name":string,"quantity":string,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number,"confidence":"low"|"medium"|"high"}],"notes":string}`;

const userText = (text) => (text?.trim() ? `Meal description: ${text.trim()}` : 'Estimate the food in this photo.');

/**
 * @param {{provider:string, apiKey:string, model:string, baseUrl?:string, text?:string, image?:{data:string, mediaType:string}}} opts
 * @returns {Promise<{items:Array, notes:string}>}
 */
export async function analyzeFood(opts) {
  const p = PROVIDERS[opts.provider];
  if (!p) throw new Error('Unknown AI provider.');
  if (!opts.apiKey && !p.keyOptional) throw new Error(`Add your ${p.label} API key in Settings to use AI recognition.`);
  if (p.needsUrl && !opts.baseUrl) throw new Error('Add the server URL for your custom AI provider in Settings.');

  let raw;
  if (opts.provider === 'anthropic') raw = await callAnthropic(opts);
  else if (opts.provider === 'gemini') raw = await callGemini(opts);
  else {
    const url = opts.provider === 'openai' ? 'https://api.openai.com/v1/chat/completions'
      : opts.provider === 'openrouter' ? 'https://openrouter.ai/api/v1/chat/completions'
        : `${opts.baseUrl}/chat/completions`;
    const headers = opts.provider === 'openrouter' ? { 'X-Title': 'HealthTrack' } : {};
    raw = await callOpenAICompatible({ ...opts, url, headers, strictSchema: opts.provider !== 'custom' });
  }
  return normalize(parseJSON(raw));
}

// ---------------------------------------------------------------------
// Claude — official Anthropic SDK
// ---------------------------------------------------------------------
const SDK_URL = 'https://esm.sh/@anthropic-ai/sdk@0.52.0';
let clientCache = { key: null, client: null };

async function getClient(apiKey) {
  if (clientCache.key === apiKey && clientCache.client) return clientCache.client;
  const { default: Anthropic } = await import(SDK_URL);
  // Browser use is intentional here: this is a personal, on-device app where each user supplies their own key.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  clientCache = { key: apiKey, client };
  return client;
}

async function callAnthropic({ apiKey, model, text, image }) {
  const client = await getClient(apiKey);
  const content = [];
  if (image) content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } });
  content.push({ type: 'text', text: userText(text) });

  const params = {
    model: model || PROVIDERS.anthropic.def,
    max_tokens: 4000,
    system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content }],
  };
  // Server-side refusal fallback is available on Opus/Sonnet 5.5; Haiku has no server-side fallback.
  const useFallback = /opus-5-5|sonnet-5-5/.test(params.model);
  const res = useFallback
    ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
    : await client.messages.create(params);

  if (res.stop_reason === 'refusal') throw new Error('The model declined to analyse this. Try a different photo or describe the meal.');
  if (res.stop_reason === 'max_tokens') throw new Error('Response was cut off — try fewer items at once.');
  const textBlock = res.content.find((b) => b.type === 'text');
  if (!textBlock) throw new Error('No result returned.');
  return textBlock.text;
}

// ---------------------------------------------------------------------
// OpenAI, OpenRouter, Ollama, LM Studio, Groq, etc. — Chat Completions REST
// ---------------------------------------------------------------------
async function callOpenAICompatible({ url, headers, apiKey, model, text, image, strictSchema }) {
  const user = image
    ? [{ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.data}` } }, { type: 'text', text: userText(text) }]
    : userText(text);
  const base = { model, messages: [{ role: 'system', content: SYSTEM + JSON_HINT }, { role: 'user', content: user }] };
  const auth = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const withSchema = { ...base, response_format: { type: 'json_schema', json_schema: { name: 'food_estimate', strict: true, schema: SCHEMA } } };

  let j;
  try {
    j = await postJSON(url, withSchema, { ...auth, ...headers });
  } catch (e) {
    // Some models/servers don't support structured outputs — retry once relying on the prompt alone.
    if (e.status !== 400 || (strictSchema && /api\.openai\.com/.test(url))) throw e;
    j = await postJSON(url, base, { ...auth, ...headers });
  }
  const choice = j.choices?.[0];
  if (!choice) throw new Error(j.error?.message || 'No result returned.');
  if (choice.message?.refusal) throw new Error('The model declined to analyse this. Try a different photo or describe the meal.');
  if (choice.finish_reason === 'length') throw new Error('Response was cut off — try fewer items at once.');
  const content = choice.message?.content;
  return Array.isArray(content) ? content.map((c) => c.text || '').join('') : content || '';
}

// ---------------------------------------------------------------------
// Google Gemini — generateContent REST
// ---------------------------------------------------------------------
// Gemini's responseSchema is an OpenAPI subset without additionalProperties.
const stripExtras = (s) => {
  if (Array.isArray(s)) return s.map(stripExtras);
  if (s && typeof s === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(s)) if (k !== 'additionalProperties') o[k] = stripExtras(v);
    return o;
  }
  return s;
};

async function callGemini({ apiKey, model, text, image }) {
  const parts = [];
  if (image) parts.push({ inline_data: { mime_type: image.mediaType, data: image.data } });
  parts.push({ text: userText(text) });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const j = await postJSON(url, {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: stripExtras(SCHEMA) },
  }, { 'x-goog-api-key': apiKey });

  if (j.promptFeedback?.blockReason) throw new Error('The model declined to analyse this. Try a different photo or describe the meal.');
  const cand = j.candidates?.[0];
  if (!cand) throw new Error('No result returned.');
  if (cand.finishReason === 'SAFETY' || cand.finishReason === 'PROHIBITED_CONTENT') throw new Error('The model declined to analyse this. Try a different photo or describe the meal.');
  if (cand.finishReason === 'MAX_TOKENS') throw new Error('Response was cut off — try fewer items at once.');
  return (cand.content?.parts || []).map((p) => p.text || '').join('');
}

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------
async function postJSON(url, body, headers = {}) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  } catch (e) {
    if (navigator.onLine === false) throw e;
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    const local = /localhost|127\.0\.0\.1|192\.168\.|10\.\d/.test(host);
    throw new Error(local
      ? `Couldn't reach ${host}. Is the server running and allowing browser requests (CORS)? For Ollama, set OLLAMA_ORIGINS to this site's address.`
      : `Couldn't reach ${host}. Check your connection or the server URL.`);
  }
  const txt = await res.text();
  let j = null;
  try { j = JSON.parse(txt); } catch { /* non-JSON error body */ }
  if (!res.ok) {
    const err = j?.error;
    const msg = (typeof err === 'string' ? err : err?.message) || j?.message || txt.slice(0, 200) || res.statusText;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  if (!j) throw new Error('Could not read the AI response.');
  return j;
}

function parseJSON(text) {
  const t = String(text || '').trim();
  try { return JSON.parse(t); } catch { /* try to salvage */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* fall through */ } }
  throw new Error('Could not read the AI response. Try again or pick a stronger model.');
}

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.max(0, n) : 0; };
const r1 = (v) => Math.round(v * 10) / 10;

function normalize(parsed) {
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  return {
    notes: typeof parsed?.notes === 'string' ? parsed.notes : '',
    items: items.filter((x) => x && x.name).map((x) => {
      const k = num(x.kcal), p = num(x.protein_g), c = num(x.carbs_g), f = num(x.fat_g);
      const quantity = String(x.quantity || '1 serving');
      return {
        name: String(x.name),
        qty: quantity,
        mult: 1,
        kcal: Math.round(k),
        p: r1(p), c: r1(c), f: r1(f),
        confidence: ['low', 'medium', 'high'].includes(x.confidence) ? x.confidence : 'medium',
        base: { s: quantity, g: 0, k, p, c, f },
      };
    }),
  };
}

export function friendlyError(e) {
  const status = e?.status;
  if (status === 401 || status === 403) return 'Invalid or unauthorised API key. Check it in Settings.';
  if (status === 404) return 'Model not found. Check the model name in Settings.';
  if (status === 402) return 'Out of credits with this AI provider.';
  if (status === 429) return 'Rate limited or quota exceeded. Wait a moment and try again.';
  if (status === 529 || status >= 500) return 'The AI service is busy. Try again shortly.';
  if (status === 400) return `Request rejected: ${e?.error?.error?.message || e.message}`;
  if (e?.name === 'TypeError' && /fetch|import/i.test(e.message)) return 'You appear to be offline. Use search or description (offline) instead.';
  return e?.message || 'Something went wrong.';
}

/** Resize an image file to max 1024px JPEG; returns {data(base64), mediaType, thumb(dataURL)} */
export async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const draw = (max, q) => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', q);
    };
    const full = draw(1024, 0.85);
    return { data: full.split(',')[1], mediaType: 'image/jpeg', preview: full, thumb: draw(96, 0.7) };
  } finally { URL.revokeObjectURL(url); }
}
