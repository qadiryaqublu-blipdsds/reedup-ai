// Vahid AI Service Layer: provayder seçimi, retry, sxem yoxlaması, loq, xərc və kredit uçotu.
// Bütün modullar AI-a YALNIZ bu funksiya ilə müraciət edir.
import { config } from '../config.js';
import { one, run, tx } from '../db.js';
import { resolveProvider, resolveTranscriber, AIError } from './providers.js';
import { validate } from './schema.js';

export { AIError };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function creditCost(service) {
  return config.credits.cost[service] ?? 1;
}

export function getBalance(companyId) {
  return one('SELECT credits FROM companies WHERE id = ?', companyId)?.credits ?? 0;
}

export function monthlyUsage(companyId) {
  return one(
    "SELECT COALESCE(SUM(credits),0) AS used FROM ai_logs WHERE company_id = ? AND status = 'ok' AND created_at >= datetime('now','start of month')",
    companyId,
  ).used;
}

export function adjustCredits(companyId, delta, reason, ref = null, userId = null) {
  return tx(() => {
    const row = one('SELECT credits FROM companies WHERE id = ?', companyId);
    if (!row) throw new AIError('Şirkət tapılmadı', { status: 404 });
    const balance = row.credits + delta;
    if (balance < 0) throw new AIError('AI kredit balansı kifayət deyil', { status: 402, code: 'insufficient_credits' });
    run('UPDATE companies SET credits = ? WHERE id = ?', balance, companyId);
    run('INSERT INTO credit_ledger (company_id, delta, balance, reason, ref, user_id) VALUES (?,?,?,?,?,?)', companyId, delta, balance, reason, ref, userId);
    return balance;
  });
}

function priceUsd(model, usage) {
  const p = config.ai.pricing[model] || Object.entries(config.ai.pricing).find(([k]) => model?.startsWith(k))?.[1];
  if (!p) return 0;
  return (usage.input * p[0] + usage.output * p[1]) / 1_000_000;
}

/**
 * @param {object} o
 * @param {string} o.companyId
 * @param {string} [o.userId]
 * @param {string} o.service       kredit/log açarı (config.credits.cost)
 * @param {'smart'|'fast'} [o.tier]
 * @param {string} o.system
 * @param {string} o.prompt
 * @param {object} [o.schema]       strict JSON schema (S.obj)
 * @param {number} [o.maxTokens]
 * @param {string} [o.ref]          əlaqəli obyekt (loq üçün)
 * @param {boolean} [o.charge]      false olduqda kredit çıxılmır (məs. namizəd tərəfli əməliyyat, şirkət hesabına sonra yazılır)
 */
export async function aiCall({ companyId, userId = null, service, tier = 'smart', system, prompt, schema, maxTokens = 8000, ref = null, charge = true }) {
  const cost = charge ? creditCost(service) : 0;
  if (cost > 0) {
    const company = one('SELECT credits, monthly_credit_limit FROM companies WHERE id = ?', companyId);
    if (!company) throw new AIError('Şirkət tapılmadı', { status: 404 });
    if (company.credits < cost) throw new AIError(`AI kredit balansı kifayət deyil (lazım: ${cost}, balans: ${company.credits})`, { status: 402, code: 'insufficient_credits' });
    if (company.monthly_credit_limit && monthlyUsage(companyId) + cost > company.monthly_credit_limit) {
      throw new AIError('Aylıq AI istifadə limiti dolub. Limiti Parametrlər bölməsində dəyişə bilərsiniz.', { status: 402, code: 'monthly_limit' });
    }
  }

  let provider;
  try {
    provider = resolveProvider();
  } catch (e) {
    run('INSERT INTO ai_logs (company_id, user_id, service, provider, status, error, ref) VALUES (?,?,?,?,?,?,?)', companyId, userId, service, config.ai.provider, 'error', e.message, ref);
    throw e;
  }
  let model = provider.models[tier] || provider.models.smart;
  // "smart" model yüklü/ləng olduqda növbəti cəhd sürətli modelə keçir — istifadəçi gözləmə əvəzinə nəticə alır.
  const fallbackModel = tier === 'smart' && provider.models.fast && provider.models.fast !== model ? provider.models.fast : null;
  let curTier = tier;
  const started = Date.now();
  let attempts = 0;
  let lastErr;
  const totalUsage = { input: 0, output: 0 };
  const maxAttempts = config.ai.maxRetries + 1 + (fallbackModel && config.ai.maxRetries === 0 ? 1 : 0);

  while (attempts < maxAttempts) {
    attempts += 1;
    try {
      const timeoutMs = curTier === 'smart' && fallbackModel ? config.ai.smartTimeoutMs : config.ai.timeoutMs;
      const out = await provider.fn({ model, tier: curTier, system, prompt, schema, maxTokens, timeoutMs });
      totalUsage.input += out.usage.input;
      totalUsage.output += out.usage.output;
      if (schema) {
        const errs = validate(schema, out.data);
        if (errs.length) throw new AIError(`AI cavabı sxemə uyğun deyil: ${errs.slice(0, 3).join('; ')}`, { retryable: true, code: 'schema' });
      }
      const costUsd = priceUsd(out.model, totalUsage);
      run(
        'INSERT INTO ai_logs (company_id, user_id, service, provider, model, tier, input_tokens, output_tokens, cost_usd, credits, status, attempts, duration_ms, ref) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        companyId, userId, service, provider.name, out.model, tier, totalUsage.input, totalUsage.output, costUsd, cost, 'ok', attempts, Date.now() - started, ref,
      );
      if (cost > 0) adjustCredits(companyId, -cost, `ai:${service}`, ref, userId);
      return { data: out.data, text: out.text, meta: { provider: provider.name, model: out.model, usage: totalUsage, credits: cost } };
    } catch (e) {
      lastErr = e;
      if (!(e instanceof AIError) || !e.retryable || attempts >= maxAttempts) break;
      if (fallbackModel && curTier === 'smart' && e.code !== 'schema' && e.code !== 'invalid_json') {
        model = fallbackModel; // yüklənmə / vaxt aşımı → dərhal sürətli model
        curTier = 'fast';
        continue;
      }
      await sleep(400 * 2 ** (attempts - 1) + Math.random() * 200);
    }
  }
  run(
    'INSERT INTO ai_logs (company_id, user_id, service, provider, model, tier, input_tokens, output_tokens, cost_usd, credits, status, error, attempts, duration_ms, ref) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    companyId, userId, service, provider.name, model, tier, totalUsage.input, totalUsage.output, priceUsd(model, totalUsage), 0, 'error', String(lastErr?.message || lastErr).slice(0, 500), attempts, Date.now() - started, ref,
  );
  if (lastErr instanceof AIError) throw lastErr;
  throw new AIError(`AI xidməti xətası: ${lastErr?.message || lastErr}`);
}

// Səs → mətn. Retry, loq və xərc uçotu aiCall ilə eynidir; kredit çıxılmır (müsahibə paketinə daxildir).
export async function aiTranscribe({ companyId, userId = null, buffer, mimeType, language = 'az', ref = null }) {
  let t;
  try {
    t = resolveTranscriber();
  } catch (e) {
    run('INSERT INTO ai_logs (company_id, user_id, service, provider, status, error, ref) VALUES (?,?,?,?,?,?,?)', companyId, userId, 'transcribe', config.ai.provider, 'error', e.message, ref);
    throw e;
  }
  const started = Date.now();
  let attempts = 0;
  let lastErr;
  while (attempts <= config.ai.maxRetries) {
    attempts += 1;
    try {
      const out = await t.fn({ model: t.model, buffer, mimeType, language });
      run(
        'INSERT INTO ai_logs (company_id, user_id, service, provider, model, tier, input_tokens, output_tokens, cost_usd, credits, status, attempts, duration_ms, ref) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        companyId, userId, 'transcribe', t.name, out.model, 'fast', out.usage.input, out.usage.output, priceUsd(out.model, out.usage), 0, 'ok', attempts, Date.now() - started, ref,
      );
      return { text: out.text, meta: { provider: t.name, model: out.model } };
    } catch (e) {
      lastErr = e;
      if (!(e instanceof AIError) || !e.retryable || attempts > config.ai.maxRetries) break;
      await sleep(400 * 2 ** (attempts - 1) + Math.random() * 200);
    }
  }
  run('INSERT INTO ai_logs (company_id, user_id, service, provider, model, tier, credits, status, error, attempts, duration_ms, ref) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    companyId, userId, 'transcribe', t.name, t.model, 'fast', 0, 'error', String(lastErr?.message || lastErr).slice(0, 500), attempts, Date.now() - started, ref);
  if (lastErr instanceof AIError) throw lastErr;
  throw new AIError(`Transkripsiya xətası: ${lastErr?.message || lastErr}`);
}

// Ödənişli paket (məs. səsli müsahibə) üçün birbaşa kredit çıxılması — AI çağırışından asılı olmayaraq.
export function chargeService(companyId, service, ref, userId = null) {
  const cost = creditCost(service);
  if (cost <= 0) return 0;
  const company = one('SELECT credits, monthly_credit_limit FROM companies WHERE id = ?', companyId);
  if (!company) throw new AIError('Şirkət tapılmadı', { status: 404 });
  if (company.credits < cost) throw new AIError(`AI kredit balansı kifayət deyil (lazım: ${cost}, balans: ${company.credits})`, { status: 402, code: 'insufficient_credits' });
  if (company.monthly_credit_limit && monthlyUsage(companyId) + cost > company.monthly_credit_limit) {
    throw new AIError('Aylıq AI istifadə limiti dolub', { status: 402, code: 'monthly_limit' });
  }
  adjustCredits(companyId, -cost, `service:${service}`, ref, userId);
  // aylıq istifadə hesablamasına düşməsi üçün loq
  run('INSERT INTO ai_logs (company_id, user_id, service, provider, credits, status, ref) VALUES (?,?,?,?,?,?,?)', companyId, userId, service, 'package', cost, 'ok', ref);
  return cost;
}

// Bütün promptlara əlavə olunan ədalətlilik qaydası.
export const FAIRNESS_RULES = `
Ədalətlilik və uyğunluq qaydaları (məcburi):
- Namizədin cinsi, yaşı, milliyyəti, etnik mənşəyi, dini, ailə vəziyyəti, hamiləliyi, əlilliyi, şəkli, görünüşü, adı və ya ünvanı əsasında heç bir bal artırma/azaltma etmə.
- Yalnız təqdim olunan mətndəki peşəkar sübutlara (təcrübə, bacarıqlar, təhsil, sertifikatlar, dillər, nailiyyətlər) əsaslan.
- Məlumat yoxdursa, uydurma; "məlumat yoxdur" kimi qeyd et.
- Sənin nəticən tövsiyədir; yekun qərarı insan (HR) verir.
`.trim();
