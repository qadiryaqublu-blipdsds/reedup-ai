// 2.1 AI CV Scoring & Analysis — oxuma (PDF/DOC/DOCX/TXT), strukturlaşdırma, dublikat aşkarlama, 100 ballıq qiymətləndirmə.
import crypto from 'node:crypto';
import { aiCall, FAIRNESS_RULES, AIError } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json, tx } from '../db.js';
import { webhook } from './webhook.js';

export const PROMPT_VERSION = { parse: 'cv-parse@1', score: 'cv-score@1' };

// ---------- Mətn çıxarma ----------
export async function extractText(buffer, filename = '') {
  try {
    return await extractRaw(buffer, filename);
  } catch (e) {
    if (e instanceof AIError) throw e;
    throw new AIError(`Fayl oxuna bilmədi (zədələnmiş və ya şifrəli ola bilər): ${e.message || e.details || 'naməlum xəta'}`, { status: 422, code: 'unreadable' });
  }
}

async function extractRaw(buffer, filename) {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'pdf' || buffer.subarray(0, 4).toString() === '%PDF') {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const r = await parser.getText();
      return clean(r.text);
    } finally {
      await parser.destroy();
    }
  }
  if (ext === 'docx') {
    const mammoth = await import('mammoth');
    const r = await mammoth.extractRawText({ buffer });
    return clean(r.value);
  }
  if (ext === 'doc') {
    const { default: WordExtractor } = await import('word-extractor');
    const doc = await new WordExtractor().extract(buffer);
    return clean(doc.getBody());
  }
  if (ext === 'txt' || ext === 'md') return clean(buffer.toString('utf8'));
  throw new AIError('Dəstəklənməyən fayl formatı. PDF, DOC, DOCX və ya TXT yükləyin.', { status: 415, code: 'unsupported' });
}

const clean = (t) => String(t || '').replace(/\u0000/g, '').replace(/^-- \d+ of \d+ --$/gm, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

// ---------- Strukturlaşdırma ----------
const PROFILE_SCHEMA = S.obj({
  full_name: S.nullable(S.str()),
  email: S.nullable(S.str()),
  phone: S.nullable(S.str()),
  city: S.nullable(S.str()),
  headline: S.nullable(S.str('Peşəkar başlıq, məs. "Baş mühasib"')),
  summary: S.str('2-3 cümləlik peşəkar xülasə (Azərbaycan dilində)'),
  total_experience_years: S.nullable(S.num('Ümumi iş təcrübəsi, il')),
  experience: S.arr(S.obj({
    title: S.str(), company: S.nullable(S.str()), start: S.nullable(S.str()), end: S.nullable(S.str()),
    years: S.nullable(S.num()), highlights: S.arr(S.str()),
  })),
  education: S.arr(S.obj({ degree: S.nullable(S.str()), field: S.nullable(S.str()), institution: S.nullable(S.str()), year: S.nullable(S.str()) })),
  skills: S.arr(S.str('Bacarıq (normallaşdırılmış qısa ad)')),
  languages: S.arr(S.obj({ language: S.str(), level: S.nullable(S.str()) })),
  certifications: S.arr(S.str()),
});

export async function parseCV({ companyId, userId, text, ref }) {
  const { data } = await aiCall({
    companyId, userId, service: 'cv_parse', tier: 'fast', ref, maxTokens: 6000,
    system: `Sən CV-ləri strukturlaşdıran köməkçisən. Yalnız mətndə olan faktları çıxar, uydurma. Doğum tarixi, yaş, cins, ailə vəziyyəti, milliyyət, din və şəkil kimi qorunan məlumatları ÇIXARMA. Bacarıqları qısa normallaşdırılmış adlarla yaz (məs. "Excel", "1C", "SQL", "Satış danışıqları").`,
    prompt: `CV mətni:\n"""\n${text.slice(0, 60000)}\n"""`,
    schema: PROFILE_SCHEMA,
  });
  // Regex ehtiyatı: model e-poçt/telefonu buraxarsa və ya səhv formatda qaytararsa (məktub göndərmək üçün ünvan düzgün olmalıdır)
  const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
  data.email = String(data.email || '').trim().toLowerCase();
  if (!new RegExp(`^${EMAIL.source}$`).test(data.email)) data.email = text.match(EMAIL)?.[0]?.toLowerCase() ?? null;
  if (!/\d{5,}/.test(String(data.phone || '').replace(/\D/g, ''))) data.phone = null;
  data.phone ||= text.match(/(\+?994|0)[\s-]?\(?\d{2}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/)?.[0] ?? null;
  return data;
}

export const normSkill = (s) => String(s).toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}+#. ]/gu, '').trim();

// Faylı qəbul edir, dublikatı yoxlayır, mətni çıxarır, AI ilə strukturlaşdırır və ATS profilinə yazır.
export async function ingestCV({ companyId, userId, buffer, filename, text, source = 'upload', consent = {}, externalId = null }) {
  const raw = text ?? (await extractText(buffer, filename));
  if (!raw || raw.length < 40) throw new AIError('CV-dən mətn çıxarıla bilmədi (skan edilmiş şəkil ola bilər).', { status: 422, code: 'empty_cv' });
  const fileHash = crypto.createHash('sha256').update(buffer ?? raw).digest('hex');

  const sameFile = one('SELECT id, full_name FROM candidates WHERE company_id = ? AND file_hash = ?', companyId, fileHash);
  if (sameFile) return { candidate: getCandidate(companyId, sameFile.id), duplicate: { type: 'same_file', of: sameFile.id } };

  const candidateId = id('cand');
  run(
    'INSERT INTO candidates (id, company_id, external_id, file_name, file_hash, cv_text, source, consent_processing, consent_matching, consent_at, parse_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    candidateId, companyId, externalId, filename ?? null, fileHash, raw, source,
    consent.processing ? 1 : 0, consent.matching ? 1 : 0, consent.processing || consent.matching ? new Date().toISOString() : null, 'pending',
  );
  let profile;
  try {
    profile = await parseCV({ companyId, userId, text: raw, ref: candidateId });
  } catch (e) {
    run("UPDATE candidates SET parse_status = 'error' WHERE id = ?", candidateId);
    throw e;
  }
  // Eyni şəxs (e-poçt və ya telefon) əvvəl yüklənibmi?
  let duplicate = null;
  const phoneDigits = profile.phone ? profile.phone.replace(/\D/g, '').slice(-9) : null;
  const prev = all('SELECT id, email, phone FROM candidates WHERE company_id = ? AND id != ? AND duplicate_of IS NULL', companyId, candidateId)
    .find((c) => (profile.email && c.email && c.email.toLowerCase() === profile.email.toLowerCase()) || (phoneDigits && c.phone && c.phone.replace(/\D/g, '').slice(-9) === phoneDigits));
  if (prev) duplicate = { type: 'same_person', of: prev.id };

  run(
    `UPDATE candidates SET full_name = ?, email = ?, phone = ?, city = ?, profile = ?, skills_index = ?, total_experience_years = ?,
     duplicate_of = ?, parse_status = 'ok', updated_at = datetime('now') WHERE id = ?`,
    profile.full_name, profile.email, profile.phone, profile.city, JSON.stringify(profile),
    '|' + profile.skills.map(normSkill).join('|') + '|', profile.total_experience_years, duplicate?.of ?? null, candidateId,
  );
  return { candidate: getCandidate(companyId, candidateId), duplicate };
}

export function getCandidate(companyId, candidateId) {
  const c = one('SELECT * FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId);
  if (!c) return null;
  const { cv_text, file_hash, ...rest } = c;
  return { ...rest, profile: json(c.profile, {}), has_cv_text: !!cv_text };
}

// ---------- Qiymətləndirmə ----------
// Çəkilər sabitdir və server tərəfdə tətbiq olunur — AI yalnız meyar balı və sübut verir (izah oluna bilən nəticə).
export const CRITERIA = {
  experience: { label: 'Peşəkar təcrübə', weight: 0.3 },
  technical_skills: { label: 'Texniki bacarıqlar', weight: 0.25 },
  requirements_fit: { label: 'Vakansiya tələblərinə uyğunluq', weight: 0.2 },
  education: { label: 'Təhsil və ixtisas', weight: 0.1 },
  languages: { label: 'Dil bilikləri', weight: 0.1 },
  certifications: { label: 'Sertifikatlar', weight: 0.05 },
};

const criterion = S.obj({ score: S.int('0-100'), reason: S.str('Qısa əsaslandırma'), evidence: S.arr(S.str('CV-dən konkret sübut (qısa sitat və ya fakt)')) });
const SCORE_SCHEMA = S.obj({
  criteria: S.obj(Object.fromEntries(Object.keys(CRITERIA).map((k) => [k, criterion]))),
  strengths: S.arr(S.str()),
  gaps: S.arr(S.str('İnkişaf etdirilməli tərəf')),
  missing_skills: S.arr(S.str('Vakansiyanın tələb etdiyi, CV-də görünməyən bacarıq')),
  summary: S.str('HR üçün 2-4 cümləlik təhlil'),
});

export function vacancyBrief(v) {
  return [
    `Vəzifə: ${v.title}`,
    v.department && `Departament: ${v.department}`,
    v.description && `Təsvir: ${v.description.slice(0, 4000)}`,
    `Tələblər: ${json(v.requirements, []).join('; ') || '—'}`,
    `Bacarıqlar: ${json(v.skills, []).join(', ') || '—'}`,
    v.min_experience_years != null && `Minimum təcrübə: ${v.min_experience_years} il`,
    v.education && `Təhsil: ${v.education}`,
    json(v.languages, []).length && `Dillər: ${json(v.languages, []).join(', ')}`,
  ].filter(Boolean).join('\n');
}

// Qiymətləndirməyə yalnız peşəkar məlumat gedir (ad, əlaqə, şəhər çıxarılır — "kor" qiymətləndirmə).
function blindProfile(p) {
  const { full_name, email, phone, city, ...pro } = p;
  return pro;
}

export async function scoreCandidate({ companyId, userId, candidateId, vacancyId }) {
  const c = one('SELECT * FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId);
  const v = one('SELECT * FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId);
  if (!c || !v) throw new AIError('Namizəd və ya vakansiya tapılmadı', { status: 404 });
  if (c.parse_status !== 'ok') throw new AIError('CV hələ emal olunmayıb', { status: 409 });

  const { data, meta } = await aiCall({
    companyId, userId, service: 'cv_score', tier: 'smart', ref: `${candidateId}:${vacancyId}`, maxTokens: 6000,
    system: `Sən təcrübəli HR analitikisən. Namizədin profilini vakansiya tələbləri ilə müqayisə edib hər meyar üzrə 0-100 bal ver. Hər bal üçün CV-dən konkret sübut göstər. Cavab Azərbaycan dilində olsun.\n${FAIRNESS_RULES}`,
    prompt: `VAKANSİYA:\n${vacancyBrief(v)}\n\nNAMİZƏD PROFİLİ (anonimləşdirilmiş):\n${JSON.stringify(blindProfile(json(c.profile, {})), null, 1).slice(0, 30000)}\n\nMeyarlar: ${Object.entries(CRITERIA).map(([k, x]) => `${k} = ${x.label}`).join('; ')}`,
    schema: SCORE_SCHEMA,
  });

  const breakdown = Object.entries(CRITERIA).map(([key, cfg]) => ({
    key, label: cfg.label, weight: cfg.weight,
    score: Math.max(0, Math.min(100, Math.round(data.criteria[key].score))),
    reason: data.criteria[key].reason, evidence: data.criteria[key].evidence,
  }));
  const score = Math.round(breakdown.reduce((s, b) => s + b.score * b.weight, 0));
  const scoreId = id('scr');
  tx(() => {
    run('DELETE FROM cv_scores WHERE company_id = ? AND candidate_id = ? AND vacancy_id = ?', companyId, candidateId, vacancyId);
    run(
      'INSERT INTO cv_scores (id, company_id, candidate_id, vacancy_id, score, breakdown, strengths, gaps, missing_skills, summary, provider, model, prompt_version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      scoreId, companyId, candidateId, vacancyId, score, JSON.stringify(breakdown), JSON.stringify(data.strengths), JSON.stringify(data.gaps),
      JSON.stringify(data.missing_skills), data.summary, meta.provider, meta.model, PROMPT_VERSION.score,
    );
  });
  const result = getScore(companyId, scoreId);
  webhook(companyId, 'cv.scored', result);
  return result;
}

export function getScore(companyId, scoreId) {
  const s = one('SELECT * FROM cv_scores WHERE id = ? AND company_id = ?', scoreId, companyId);
  if (!s) return null;
  return {
    ...s, breakdown: json(s.breakdown, []), strengths: json(s.strengths, []), gaps: json(s.gaps, []), missing_skills: json(s.missing_skills, []),
    disclaimer: 'AI tövsiyəsidir; yekun qərarı HR verir.',
  };
}

export function rankingForVacancy(companyId, vacancyId, limit = 200) {
  return all(
    `SELECT s.id AS score_id, s.score, s.summary, s.missing_skills, s.created_at, c.id AS candidate_id, c.full_name, c.email, c.total_experience_years, c.duplicate_of,
            a.id AS application_id, a.stage
     FROM cv_scores s JOIN candidates c ON c.id = s.candidate_id
     LEFT JOIN applications a ON a.candidate_id = s.candidate_id AND a.vacancy_id = s.vacancy_id
     WHERE s.company_id = ? AND s.vacancy_id = ? ORDER BY s.score DESC LIMIT ?`,
    companyId, vacancyId, limit,
  ).map((r) => ({ ...r, missing_skills: json(r.missing_skills, []) }));
}

// HR üçün mətn hesabatı (yüklənə bilən)
export function scoreReportText(companyId, scoreId) {
  const s = getScore(companyId, scoreId);
  if (!s) return null;
  const c = one('SELECT full_name FROM candidates WHERE id = ?', s.candidate_id);
  const v = one('SELECT title FROM vacancies WHERE id = ?', s.vacancy_id);
  return [
    `REEDUP — AI CV TƏHLİLİ HESABATI`,
    `Namizəd: ${c?.full_name ?? '—'}   Vakansiya: ${v?.title ?? '—'}`,
    `Ümumi uyğunluq: ${s.score}/100   Tarix: ${s.created_at}   Model: ${s.provider}/${s.model} (${s.prompt_version})`,
    '',
    'MEYARLAR:',
    ...s.breakdown.map((b) => `- ${b.label} (çəki ${Math.round(b.weight * 100)}%): ${b.score}/100 — ${b.reason}${b.evidence.length ? `\n    Sübut: ${b.evidence.join(' | ')}` : ''}`),
    '',
    'GÜCLÜ TƏRƏFLƏR:', ...s.strengths.map((x) => `- ${x}`),
    '', 'İNKİŞAF ETDİRİLMƏLİ:', ...s.gaps.map((x) => `- ${x}`),
    '', 'ÇATIŞMAYAN BACARIQLAR:', ...(s.missing_skills.length ? s.missing_skills.map((x) => `- ${x}`) : ['- yoxdur']),
    '', 'XÜLASƏ:', s.summary,
    '', s.disclaimer,
  ].join('\n');
}
