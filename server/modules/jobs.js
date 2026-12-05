// 2.3 AI Job Description Generator + daxili məlumata əsaslanan əməkhaqqı intervalı + ayrı-seçkilik yoxlaması.
import { aiCall, AIError } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { all } from '../db.js';

// Ayrı-seçkilik yarada biləcək ifadələr (lokal, pulsuz yoxlama). AI yoxlaması ilə birlikdə işləyir.
// Unicode söz sərhədi (\b Azərbaycan hərflərində düzgün işləmir).
const W = (body) => new RegExp(`(?<![\\p{L}])(?:${body})(?![\\p{L}])`, 'iu');
const BIAS_PATTERNS = [
  [/\d{2}\s*[-–]\s*\d{2}\s*yaş/iu, 'Yaş həddi göstərilib'],
  [/yaşı\s*\d{2}/iu, 'Yaş tələbi'],
  [W('gənc|cavan'), 'Yaşla bağlı ifadə ("gənc")'],
  [W('(?:qadın|xanım|kişi|oğlan|qız)(?:lar)?(?:\\s+namizəd(?:lər)?)?\\s+(?:tələb olunur|qəbul edilir|olmalıdır)|yalnız\\s+(?:qadın|xanım|kişi|oğlan|qız)(?:lar)?'), 'Cinsə görə məhdudiyyət'],
  [W('subay|evli|uşaqsız|ailəli'), 'Ailə vəziyyəti tələbi'],
  [/(xoş|gözəl|cəlbedici)\s+(xarici\s+)?görünüş/iu, 'Görünüş tələbi'],
  [W('boy|çəki') , 'Fiziki göstərici tələbi'],
  [W('slavyan|milliyyəti|azərbaycanlı olmalı'), 'Milliyyət/etnik mənşə tələbi'],
  [W('müsəlman|xristian|dini'), 'Din ilə bağlı ifadə'],
  [/\b(young|male only|female only|attractive)\b/i, 'Discriminatory wording (EN)'],
  [/молод|только мужчин|только женщин|славян|привлекательн/iu, 'Дискриминационная формулировка (RU)'],
];

export function biasCheck(text) {
  const found = [];
  for (const [re, label] of BIAS_PATTERNS) {
    const m = String(text || '').match(re);
    if (m) found.push({ phrase: m[0], issue: label });
  }
  return found;
}

// Əməkhaqqı yalnız şirkətin öz vakansiya məlumatlarından hesablanır. Məlumat yoxdursa rəqəm uydurulmur.
export function internalSalaryRange(companyId, title) {
  const words = String(title).toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  const rows = all('SELECT title, salary_min, salary_max FROM vacancies WHERE company_id = ? AND (salary_min IS NOT NULL OR salary_max IS NOT NULL)', companyId)
    .filter((r) => words.some((w) => r.title.toLowerCase().includes(w)));
  if (rows.length < 2) return { available: false, sample_size: rows.length, note: 'Daxili əməkhaqqı məlumatı kifayət deyil (ən az 2 oxşar vakansiya lazımdır). Rəqəm təklif edilmir.' };
  const mins = rows.map((r) => r.salary_min ?? r.salary_max).sort((a, b) => a - b);
  const maxs = rows.map((r) => r.salary_max ?? r.salary_min).sort((a, b) => a - b);
  const median = (a) => (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2);
  return { available: true, sample_size: rows.length, min: Math.round(median(mins)), max: Math.round(median(maxs)), currency: 'AZN', basis: 'Şirkətin oxşar vakansiyalarının median dəyərləri' };
}

const LANG_NAMES = { az: 'Azərbaycan', en: 'English', ru: 'Русский' };
const JD_SCHEMA = S.obj({
  versions: S.arr(S.obj({
    language: S.enum(['az', 'en', 'ru']),
    title: S.str(),
    summary: S.str('Vəzifənin 2-3 cümləlik təsviri'),
    responsibilities: S.arr(S.str()),
    requirements: S.arr(S.str()),
    education: S.str(),
    experience: S.str(),
    competencies: S.arr(S.str()),
    skills: S.arr(S.str('Qısa bacarıq adı')),
    benefits: S.arr(S.str()),
  })),
  min_experience_years: S.nullable(S.num()),
  bias_flags: S.arr(S.obj({ phrase: S.str(), issue: S.str(), suggestion: S.str() })),
});

export async function generateJD({ companyId, userId, title, department, level, notes, languages = ['az'] }) {
  if (!title || String(title).trim().length < 2) throw new AIError('Vəzifə adı tələb olunur', { status: 400 });
  const langs = [...new Set(languages)].filter((l) => LANG_NAMES[l]);
  if (!langs.length) langs.push('az');
  const { data, meta } = await aiCall({
    companyId, userId, service: 'jd_generate', tier: 'smart', maxTokens: 10000,
    system: `Sən Azərbaycan əmək bazarını bilən peşəkar HR kopiraytersən. Aydın, inklüziv və peşəkar vakansiya mətni yaz. Yaş, cins, ailə vəziyyəti, görünüş, milliyyət, din kimi ayrı-seçkilik yaradan tələblər YAZMA. Əməkhaqqı rəqəmi YAZMA (o, daxili məlumatdan ayrıca hesablanır). İstifadəçi qeydlərində ayrı-seçkilik ifadəsi varsa, onu bias_flags-a əlavə et və neytral alternativ təklif et.`,
    prompt: `Vəzifə: ${title}\nDepartament: ${department || '—'}\nSəviyyə: ${level || '—'}\nƏlavə qeydlər: ${notes || '—'}\nDillər: ${langs.map((l) => `${l} (${LANG_NAMES[l]})`).join(', ')} — hər dil üçün ayrıca versiya qaytar, mətni həmin dildə yaz.`,
    schema: JD_SCHEMA,
  });
  const localFlags = biasCheck(`${notes || ''}\n${data.versions.map((v) => [v.summary, ...v.requirements].join('\n')).join('\n')}`);
  return {
    ...data,
    bias_flags: [...data.bias_flags, ...localFlags.map((f) => ({ ...f, suggestion: 'Bu ifadəni çıxarın və ya peşəkar meyarla əvəz edin.' }))],
    salary: internalSalaryRange(companyId, title),
    meta,
  };
}

// Şablonlar (AI-sız, pulsuz başlanğıc)
export const TEMPLATES = [
  { key: 'accountant', title: 'Mühasib', department: 'Maliyyə', skills: ['1C', 'Excel', 'Vergi uçotu', 'MHBS'], min_experience_years: 2 },
  { key: 'sales_manager', title: 'Satış meneceri', department: 'Satış', skills: ['B2B satış', 'CRM', 'Danışıqlar', 'Müştəri əlaqələri'], min_experience_years: 1 },
  { key: 'hr_manager', title: 'HR menecer', department: 'İnsan resursları', skills: ['İşə qəbul', 'Əmək Məcəlləsi', 'Onboarding', 'HR analitika'], min_experience_years: 3 },
  { key: 'backend_dev', title: 'Backend developer', department: 'IT', skills: ['Node.js', 'SQL', 'REST API', 'Docker'], min_experience_years: 2 },
  { key: 'cashier', title: 'Kassir', department: 'Pərakəndə', skills: ['Kassa əməliyyatları', 'Müştəri xidməti'], min_experience_years: 0 },
  { key: 'call_center', title: 'Çağrı mərkəzi operatoru', department: 'Müştəri xidmətləri', skills: ['Ünsiyyət', 'CRM', 'Problem həlli'], min_experience_years: 0 },
];
