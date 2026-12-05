// AI provayder adapterləri. Hər biri eyni interfeysi verir:
//   generate({ model, tier, system, prompt, schema, maxTokens }) -> { text, data, usage: { input, output }, model }
// Yeni provayder əlavə etmək üçün bu faylda bir adapter yazmaq kifayətdir — modullar dəyişmir.
import { config } from '../config.js';

export class AIError extends Error {
  constructor(message, { retryable = false, status = 502, code = 'ai_error' } = {}) {
    super(message);
    this.retryable = retryable;
    this.status = status;
    this.code = code;
  }
}

const isRetryableStatus = (s) => s === 408 || s === 409 || s === 429 || (s >= 500 && s < 600);

function parseJSON(text) {
  const cleaned = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new AIError('AI cavabı etibarlı JSON deyil', { retryable: true, code: 'invalid_json' });
  }
}

// ---------------- Claude (Anthropic) ----------------
let anthropicClient;
async function claude({ model, tier, system, prompt, schema, maxTokens }) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  anthropicClient ??= new Anthropic({ apiKey: config.ai.keys.claude, maxRetries: 0, timeout: config.ai.timeoutMs });
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: prompt }],
    output_config: {
      effort: tier === 'smart' ? 'medium' : 'low',
      ...(schema ? { format: { type: 'json_schema', schema } } : {}),
    },
  };
  // Opus 5.5 / Sonnet 5.5 üçün server tərəfli fallback (təhlükəsizlik klassifikatoru imtina edərsə).
  const useFallback = config.ai.claudeFallbacks !== 'off' && /claude-(opus|sonnet)-5-5/.test(model);
  let res;
  try {
    res = useFallback
      ? await anthropicClient.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : await anthropicClient.messages.create(params);
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      throw new AIError(`Claude API xətası (${e.status ?? 'şəbəkə'}): ${e.message}`, {
        retryable: e.status === undefined || isRetryableStatus(e.status),
        status: e.status === 429 ? 429 : 502,
      });
    }
    throw e;
  }
  if (res.stop_reason === 'refusal') {
    throw new AIError('AI bu sorğunu emal etməkdən imtina etdi', { code: 'refusal', status: 422 });
  }
  if (res.stop_reason === 'max_tokens') {
    throw new AIError('AI cavabı token limitinə görə kəsildi', { retryable: false, code: 'max_tokens' });
  }
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return {
    text,
    data: schema ? parseJSON(text) : null,
    usage: { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0 },
    model: res.model || model,
  };
}

// ---------------- Gemini (Google) ----------------
let geminiClient;
const noThinking = new Set(); // thinkingLevel dəstəkləməyən modellər (400 cavabından sonra yadda saxlanılır)
async function gemini({ model, tier, system, prompt, schema, maxTokens, timeoutMs }) {
  const { GoogleGenAI } = await import('@google/genai');
  geminiClient ??= new GoogleGenAI({ apiKey: config.ai.keys.gemini, httpOptions: { timeout: config.ai.timeoutMs } });
  const level = config.ai.geminiThinking[tier === 'smart' ? 'smart' : 'fast'];
  const request = (withThinking) => geminiClient.models.generateContent({
    model,
    contents: prompt,
    config: {
      ...(timeoutMs ? { httpOptions: { timeout: Math.max(10000, timeoutMs) } } : {}), // Gemini minimum 10 san qəbul edir
      systemInstruction: system,
      maxOutputTokens: maxTokens,
      // Default "thinking" cavabı bir neçə dəfə ləngidir — səviyyə konfiqurasiyadan
      ...(withThinking ? { thinkingConfig: { thinkingLevel: level } } : {}),
      // responseJsonSchema standart JSON Schema qəbul edir (köhnə responseSchema OpenAPI alt-dəsti əvəzinə).
      ...(schema ? { responseMimeType: 'application/json', responseJsonSchema: schema } : {}),
    },
  });
  let res;
  try {
    const useThinking = level && level !== 'off' && !noThinking.has(model);
    try {
      res = await request(useThinking);
    } catch (e) {
      if (!useThinking || !/thinking/i.test(String(e?.message))) throw e;
      noThinking.add(model); // model bu səviyyəni dəstəkləmir — parametrsiz təkrar
      res = await request(false);
    }
  } catch (e) {
    // Vaxt aşımı DOMException (code 20) verir — HTTP statusu deyil, şəbəkə xətası kimi (təkrarlana bilən) sayılır
    const raw = Number(e?.status ?? e?.code);
    const status = raw >= 100 ? raw : undefined;
    const timedOut = e?.name === 'AbortError' || /abort/i.test(String(e?.message));
    throw new AIError(timedOut ? 'Gemini vaxtında cavab vermədi' : `Gemini API xətası (${status ?? 'şəbəkə'}): ${e.message}`, {
      retryable: status === undefined || isRetryableStatus(status),
      status: status === 429 ? 429 : 502,
    });
  }
  const text = res.text ?? '';
  if (!text) throw new AIError('Gemini boş cavab qaytardı (ola bilsin təhlükəsizlik filtri)', { code: 'empty', retryable: true });
  return {
    text,
    data: schema ? parseJSON(text) : null,
    usage: { input: res.usageMetadata?.promptTokenCount ?? 0, output: res.usageMetadata?.candidatesTokenCount ?? 0 },
    model,
  };
}

// ---------------- OpenAI ----------------
let openaiClient;
async function openai({ model, system, prompt, schema, maxTokens }) {
  const { default: OpenAI } = await import('openai');
  openaiClient ??= new OpenAI({ apiKey: config.ai.keys.openai, maxRetries: 0, timeout: config.ai.timeoutMs });
  let res;
  try {
    res = await openaiClient.chat.completions.create({
      model,
      max_completion_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } } } : {}),
    });
  } catch (e) {
    throw new AIError(`OpenAI API xətası (${e.status ?? 'şəbəkə'}): ${e.message}`, {
      retryable: e.status === undefined || isRetryableStatus(e.status),
      status: e.status === 429 ? 429 : 502,
    });
  }
  const choice = res.choices?.[0];
  if (choice?.message?.refusal) throw new AIError('AI bu sorğunu emal etməkdən imtina etdi', { code: 'refusal', status: 422 });
  const text = choice?.message?.content ?? '';
  return {
    text,
    data: schema ? parseJSON(text) : null,
    usage: { input: res.usage?.prompt_tokens ?? 0, output: res.usage?.completion_tokens ?? 0 },
    model: res.model || model,
  };
}

// ---------------- Mock (yalnız avtomatik testlər) ----------------
// Sxemə uyğun deterministik cavab qurur. config.assertProductionConfig production-da bunu bloklayır.
function mockValue(s, key = '') {
  if (s.anyOf) return mockValue(s.anyOf.find((x) => x.type !== 'null'), key);
  switch (s.type) {
    case 'string': return s.enum ? s.enum[0] : `test ${key}`.trim();
    case 'number': return /score|overall|percent|match/i.test(key) ? 72 : 3;
    case 'integer': return /score|overall|percent|match/i.test(key) ? 72 : key === 'answer' ? 0 : 3;
    case 'boolean': return false;
    case 'array': return [mockValue(s.items, key), mockValue(s.items, key), mockValue(s.items, key)];
    case 'object': return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, mockValue(v, k)]));
    default: return null;
  }
}
async function mock({ model, schema, prompt }) {
  const data = schema ? mockValue(schema) : null;
  const text = schema ? JSON.stringify(data) : `Test cavabı: ${String(prompt).slice(0, 60)}`;
  return { text, data, usage: { input: Math.ceil(String(prompt).length / 4), output: Math.ceil(text.length / 4) }, model };
}

export const providers = { claude, gemini, openai, mock };

// ---------------- Səs → mətn (transkripsiya) ----------------
// Eyni interfeys: transcribe({ model, buffer, mimeType, language }) -> { text, usage, model }
// Yalnız SƏS göndərilir (video heç vaxt AI-a ötürülmür) — üz ifadəsi/emosiya təhlili mümkün deyil.
const LANG_NAME = { az: 'Azərbaycan', en: 'ingilis', ru: 'rus' };
const TRANSCRIBE_PROMPT = (language) => `Bu səs yazısını sözbəsöz mətnə çevir (${LANG_NAME[language] || 'Azərbaycan'} dilində; danışan başqa dildə danışırsa, həmin dildə yaz). Yalnız deyilənləri yaz: şərh, xülasə, səs tonu, emosiya, aksent və danışanın xüsusiyyətləri barədə heç nə əlavə etmə. Səs yoxdursa və ya anlaşılmırsa boş mətn qaytar.`;

const transcribers = {
  async gemini({ model, buffer, mimeType, language }) {
    const { GoogleGenAI } = await import('@google/genai');
    geminiClient ??= new GoogleGenAI({ apiKey: config.ai.keys.gemini });
    let res;
    try {
      res = await geminiClient.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mimeType.split(';')[0], data: buffer.toString('base64') } }, { text: TRANSCRIBE_PROMPT(language) }] }],
        config: { maxOutputTokens: 8000, responseMimeType: 'application/json', responseJsonSchema: { type: 'object', properties: { transcript: { type: 'string' } }, required: ['transcript'], additionalProperties: false } },
      });
    } catch (e) {
      const status = Number(e?.status ?? e?.code) || undefined;
      throw new AIError(`Gemini transkripsiya xətası (${status ?? 'şəbəkə'}): ${e.message}`, { retryable: status === undefined || isRetryableStatus(status), status: status === 429 ? 429 : 502 });
    }
    const data = parseJSON(res.text ?? '{"transcript":""}');
    return { text: String(data.transcript || '').trim(), usage: { input: res.usageMetadata?.promptTokenCount ?? 0, output: res.usageMetadata?.candidatesTokenCount ?? 0 }, model };
  },
  async openai({ buffer, mimeType, language }) {
    const { default: OpenAI, toFile } = await import('openai');
    openaiClient ??= new OpenAI({ apiKey: config.ai.keys.openai, maxRetries: 0, timeout: config.ai.timeoutMs });
    const model = config.ai.openaiTranscribeModel;
    try {
      const ext = /webm/.test(mimeType) ? 'webm' : /ogg/.test(mimeType) ? 'ogg' : /mp4|m4a/.test(mimeType) ? 'm4a' : 'wav';
      const r = await openaiClient.audio.transcriptions.create({ file: await toFile(buffer, `answer.${ext}`, { type: mimeType }), model, language: ['az', 'en', 'ru'].includes(language) ? language : undefined });
      return { text: String(r.text || '').trim(), usage: { input: Math.ceil(buffer.length / 1000), output: Math.ceil(String(r.text || '').length / 4) }, model };
    } catch (e) {
      throw new AIError(`OpenAI transkripsiya xətası (${e.status ?? 'şəbəkə'}): ${e.message}`, { retryable: e.status === undefined || isRetryableStatus(e.status), status: e.status === 429 ? 429 : 502 });
    }
  },
  async mock({ buffer }) {
    return { text: `Test transkripti (${buffer.length} bayt səs)`, usage: { input: 10, output: 10 }, model: 'mock-transcribe' };
  },
};

// Claude səs qəbul etmir: transkripsiya üçün açarı olan Gemini və ya OpenAI istifadə olunur (AI_TRANSCRIBE_PROVIDER ilə seçilə bilər).
export function resolveTranscriber() {
  const preferred = config.ai.transcribeProvider || config.ai.provider;
  const order = [preferred, 'gemini', 'openai'].filter((x, i, a) => a.indexOf(x) === i);
  for (const name of order) {
    if (!transcribers[name]) continue;
    if (name === 'mock' || config.ai.keys[name]) return { name, fn: transcribers[name], model: name === 'gemini' ? config.ai.models.gemini.fast : name };
  }
  throw new AIError('Səs transkripsiyası üçün Gemini və ya OpenAI API açarı lazımdır (.env: GEMINI_API_KEY və ya OPENAI_API_KEY)', { status: 503, code: 'not_configured' });
}

export function resolveProvider() {
  const name = config.ai.provider;
  if (!providers[name]) throw new AIError(`Naməlum AI provayderi: ${name}`, { status: 500 });
  if (name !== 'mock' && !config.ai.keys[name]) {
    throw new AIError(`${name} API açarı serverdə təyin edilməyib (.env)`, { status: 503, code: 'not_configured' });
  }
  return { name, fn: providers[name], models: config.ai.models[name] };
}
