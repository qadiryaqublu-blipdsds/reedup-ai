// 6. AI Salary Recommendation. Bütün rəqəmlər şirkətin öz məlumatlarından DETERMİNİSTİK hesablanır:
// daxili əməkhaqqı diapazonları, HR-ın daxil etdiyi bazar məlumatları, vakansiya diapazonu, keçmiş təkliflər.
// Məlumat yoxdursa rəqəm təklif edilmir. AI yalnız hesablanmış rəqəmləri izah edir, yeni rəqəm yaratmır.
import { aiCall } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id } from '../db.js';
import { fail, must, clampStr, numOrNull } from './common.js';

const STOP = new Set(['üzrə', 'və', 'the', 'and', 'of', 'for', 'baş', 'senior', 'junior', 'lead', 'aparıcı', 'kiçik', 'böyük']);
const words = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
// Vəzifə adları oxşarlığı (Jaccard); 0.34+ oxşar sayılır
export function similarity(a, b) {
  const A = new Set(words(a)); const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  const inter = [...A].filter((w) => B.has(w)).length;
  return inter / new Set([...A, ...B]).size;
}
const median = (arr) => { const a = [...arr].sort((x, y) => x - y); if (!a.length) return null; return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
const round10 = (x) => (x == null ? null : Math.round(x / 10) * 10);

// ---------- Diapazonlar ----------
export function listBands(companyId) {
  return all('SELECT * FROM salary_bands WHERE company_id = ? ORDER BY kind, title', companyId);
}
export function saveBand(companyId, userId, body, bandId = null) {
  const min = numOrNull(body.min); const max = numOrNull(body.max);
  if (!body.title || min == null || max == null) throw fail('Vəzifə, minimum və maksimum tələb olunur');
  if (min < 0 || max < min) throw fail('Maksimum minimumdan kiçik ola bilməz');
  const kind = body.kind === 'market' ? 'market' : 'internal';
  if (kind === 'market' && !String(body.source_note || '').trim()) throw fail('Bazar məlumatı üçün mənbə göstərilməlidir (məs. sorğu adı, il)');
  const vals = [clampStr(body.title, 200), clampStr(body.level, 60) || null, clampStr(body.department, 120) || null, min, max, clampStr(body.currency || 'AZN', 6), kind, clampStr(body.source_note, 300) || null, body.valid_from || null];
  if (bandId) {
    must(one('SELECT id FROM salary_bands WHERE id = ? AND company_id = ?', bandId, companyId), 'Diapazon tapılmadı');
    run('UPDATE salary_bands SET title = ?, level = ?, department = ?, min = ?, max = ?, currency = ?, kind = ?, source_note = ?, valid_from = ? WHERE id = ?', ...vals, bandId);
    return one('SELECT * FROM salary_bands WHERE id = ?', bandId);
  }
  const bid = id('band');
  run('INSERT INTO salary_bands (id, company_id, title, level, department, min, max, currency, kind, source_note, valid_from, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', bid, companyId, ...vals, userId);
  return one('SELECT * FROM salary_bands WHERE id = ?', bid);
}
export function deleteBand(companyId, bandId) {
  run('DELETE FROM salary_bands WHERE id = ? AND company_id = ?', bandId, companyId);
  return { ok: true };
}

function bestBand(companyId, title, kind, department) {
  const rows = all('SELECT * FROM salary_bands WHERE company_id = ? AND kind = ?', companyId, kind)
    .map((b) => ({ ...b, sim: similarity(b.title, title) + (department && b.department && b.department === department ? 0.1 : 0) }))
    .filter((b) => b.sim >= 0.34).sort((a, b) => b.sim - a.sim);
  return rows[0] || null;
}

// Eyni/oxşar vəzifələr üzrə daxili təhlil: vakansiya diapazonları və işə qəbul olunanlara edilən təkliflər
export function internalAnalysis(companyId, title, excludeVacancyId = null) {
  const vacs = all('SELECT id, title, salary_min, salary_max, currency FROM vacancies WHERE company_id = ? AND (salary_min IS NOT NULL OR salary_max IS NOT NULL)', companyId)
    .filter((v) => v.id !== excludeVacancyId && similarity(v.title, title) >= 0.34);
  const offers = all(`SELECT a.offer_amount, a.stage, a.offer_currency, v.title FROM applications a JOIN vacancies v ON v.id = a.vacancy_id
    WHERE a.company_id = ? AND a.offer_amount IS NOT NULL`, companyId).filter((o) => similarity(o.title, title) >= 0.34);
  const hired = offers.filter((o) => o.stage === 'hired').map((o) => o.offer_amount);
  return {
    similar_vacancies: vacs.length,
    vacancy_min_median: median(vacs.map((v) => v.salary_min ?? v.salary_max)),
    vacancy_max_median: median(vacs.map((v) => v.salary_max ?? v.salary_min)),
    hired_offers: hired.length,
    hired_min: hired.length ? Math.min(...hired) : null,
    hired_median: median(hired),
    hired_max: hired.length ? Math.max(...hired) : null,
  };
}

/**
 * Tövsiyə. Diapazon mənbəyi prioriteti: daxili diapazon → vakansiyanın öz diapazonu → oxşar vakansiyalar (≥2) → işə qəbul təklifləri (≥2).
 * Namizəd verilərsə, təcrübəyə görə diapazon daxilində mövqe hesablanır.
 */
export function recommend(companyId, { vacancyId, candidateId = null }) {
  const v = must(one('SELECT * FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId), 'Vakansiya tapılmadı');
  const c = candidateId ? must(one('SELECT id, full_name, total_experience_years FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId), 'Namizəd tapılmadı') : null;
  const internal = bestBand(companyId, v.title, 'internal', v.department);
  const market = bestBand(companyId, v.title, 'market', v.department);
  const analysis = internalAnalysis(companyId, v.title, v.id);
  let range = null;
  if (internal) range = { min: internal.min, max: internal.max, currency: internal.currency, basis: `Daxili əməkhaqqı diapazonu: "${internal.title}"${internal.level ? ` (${internal.level})` : ''}` };
  else if (v.salary_min != null && v.salary_max != null) range = { min: v.salary_min, max: v.salary_max, currency: v.currency || 'AZN', basis: 'Vakansiyada göstərilən diapazon' };
  else if (analysis.similar_vacancies >= 2) range = { min: analysis.vacancy_min_median, max: analysis.vacancy_max_median, currency: 'AZN', basis: `${analysis.similar_vacancies} oxşar vakansiyanın median dəyərləri` };
  else if (analysis.hired_offers >= 2) range = { min: analysis.hired_min, max: analysis.hired_max, currency: 'AZN', basis: `Oxşar vəzifələrə edilmiş ${analysis.hired_offers} qəbul olunmuş təklif` };

  const missing = [];
  if (!internal) missing.push('Bu vəzifə üçün daxili əməkhaqqı diapazonu daxil edilməyib');
  if (!market) missing.push('Bazar məlumatı (benchmark) daxil edilməyib');
  if (!range) {
    return { available: false, vacancy: { id: v.id, title: v.title }, missing, analysis, note: 'Etibarlı məlumat olmadığı üçün əməkhaqqı rəqəmi təklif edilmir. Parametrlərdə daxili diapazon və ya bazar məlumatı əlavə edin.' };
  }

  let point = null;
  if (c) {
    const years = c.total_experience_years;
    if (years == null) missing.push('Namizədin təcrübə müddəti məlum deyil — diapazonun ortası göstərilir');
    const minExp = v.min_experience_years ?? 0;
    const pos = years == null ? 0.5 : Math.max(0, Math.min(1, (years - minExp) / Math.max(5, minExp + 3)));
    point = { amount: round10(range.min + pos * (range.max - range.min)), position_pct: Math.round(pos * 100), basis: years == null ? 'Diapazonun ortası' : `${years} il təcrübə, tələb olunan minimum ${minExp} il` };
  }
  const marketCmp = market ? {
    title: market.title, min: market.min, max: market.max, currency: market.currency, source: market.source_note,
    midpoint_diff_pct: Math.round((((range.min + range.max) / 2) / ((market.min + market.max) / 2) - 1) * 100),
  } : null;

  const offers = all(`SELECT a.id, a.offer_amount, a.offer_currency, a.stage, a.offer_status, c.full_name FROM applications a JOIN candidates c ON c.id = a.candidate_id
    WHERE a.vacancy_id = ? AND a.offer_amount IS NOT NULL ORDER BY a.offer_amount DESC`, v.id)
    .map((o) => ({ ...o, position: o.offer_amount < range.min ? 'below' : o.offer_amount > range.max ? 'above' : 'within' }));

  return {
    available: true, vacancy: { id: v.id, title: v.title, department: v.department },
    candidate: c ? { id: c.id, full_name: c.full_name, experience_years: c.total_experience_years } : null,
    range: { ...range, min: round10(range.min), max: round10(range.max), midpoint: round10((range.min + range.max) / 2) },
    recommended: point, market: marketCmp, internal_analysis: analysis, offers, missing,
  };
}

// Büdcə planlaması: açıq vakansiyalar üzrə aylıq/illik fond
export function budget(companyId) {
  const vacs = all("SELECT id, title, department FROM vacancies WHERE company_id = ? AND status IN ('open','paused','draft')", companyId);
  const rows = vacs.map((v) => {
    const r = recommend(companyId, { vacancyId: v.id });
    return { vacancy_id: v.id, title: v.title, department: v.department, available: r.available, min: r.range?.min ?? null, midpoint: r.range?.midpoint ?? null, max: r.range?.max ?? null, basis: r.range?.basis ?? null };
  });
  const ok = rows.filter((r) => r.available);
  const sum = (k) => ok.reduce((s, r) => s + (r[k] || 0), 0);
  const byDept = {};
  for (const r of ok) { const d = r.department || 'Göstərilməyib'; byDept[d] = (byDept[d] || 0) + r.midpoint; }
  return {
    vacancies: rows,
    monthly: { min: sum('min'), midpoint: sum('midpoint'), max: sum('max') },
    annual: { min: sum('min') * 12, midpoint: sum('midpoint') * 12, max: sum('max') * 12 },
    by_department: Object.entries(byDept).map(([department, monthly]) => ({ department, monthly, annual: monthly * 12 })),
    excluded: rows.filter((r) => !r.available).map((r) => r.title),
    note: 'Hesablamaya yalnız əməkhaqqı məlumatı olan vakansiyalar daxildir (hər vakansiya üçün 1 ştat).',
  };
}

export function setOffer(companyId, applicationId, { amount, currency }) {
  must(one('SELECT id FROM applications WHERE id = ? AND company_id = ?', applicationId, companyId), 'Müraciət tapılmadı');
  const a = numOrNull(amount);
  if (a != null && a < 0) throw fail('Məbləğ mənfi ola bilməz');
  run('UPDATE applications SET offer_amount = ?, offer_currency = ? WHERE id = ?', a, clampStr(currency || 'AZN', 6), applicationId);
  return one('SELECT * FROM applications WHERE id = ?', applicationId);
}

const EXPLAIN_SCHEMA = S.obj({ explanation: S.str('HR üçün 3-5 cümləlik izah'), negotiation_tips: S.arr(S.str()), risks: S.arr(S.str()) });
export async function explain({ companyId, userId, vacancyId, candidateId }) {
  const rec = recommend(companyId, { vacancyId, candidateId });
  if (!rec.available) throw fail(rec.note, 409);
  const { data } = await aiCall({
    companyId, userId, service: 'salary_explain', tier: 'fast', ref: vacancyId, maxTokens: 1500,
    system: 'Sən kompensasiya mütəxəssisisən. YALNIZ verilmiş JSON-dakı rəqəmlərdən istifadə et; yeni rəqəm, bazar məlumatı və ya faiz UYDURMA. Məlumat çatışmırsa bunu qeyd et. Namizədin cinsi, yaşı və s. əməkhaqqına təsir etməməlidir. Azərbaycan dilində yaz.',
    prompt: JSON.stringify(rec),
    schema: EXPLAIN_SCHEMA,
  });
  return { ...rec, ai: data };
}
