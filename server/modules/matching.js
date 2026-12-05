// 2.2 AI Candidate Matching — bütün namizəd bazası üzrə uyğunluq (razılıq nəzərə alınmaqla).
// Mərhələ 1: bacarıq indeksi üzrə sürətli leksik filtr (pulsuz). Mərhələ 2: ən yaxşı N namizədin AI ilə yenidən sıralanması.
import { aiCall, FAIRNESS_RULES, AIError } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, json } from '../db.js';
import { normSkill, vacancyBrief } from './cv.js';

const tokens = (s) => new Set(String(s || '').toLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter((w) => w.length > 2));

function lexicalScore(v, c) {
  const vSkills = json(v.skills, []).map(normSkill).filter(Boolean);
  const cProfile = json(c.profile, {});
  const cSkills = new Set((cProfile.skills || []).map(normSkill));
  const skillHits = vSkills.filter((s) => cSkills.has(s) || c.skills_index.includes(s));
  const skillPart = vSkills.length ? skillHits.length / vSkills.length : 0;
  const titleT = tokens(v.title);
  const candT = tokens([cProfile.headline, ...(cProfile.experience || []).map((e) => e.title)].join(' '));
  const titlePart = titleT.size ? [...titleT].filter((t) => candT.has(t)).length / titleT.size : 0;
  const exp = c.total_experience_years ?? 0;
  const expPart = v.min_experience_years ? Math.min(1, exp / v.min_experience_years) : 0.5;
  return { score: Math.round(100 * (0.55 * skillPart + 0.3 * titlePart + 0.15 * expPart)), skillHits };
}

// Vakansiyaya uyğun namizədlər. Müraciət etməyənlər yalnız consent_matching=1 olduqda daxil edilir.
export function eligibleCandidates(companyId, vacancyId) {
  return all(
    `SELECT c.*, (SELECT a.id FROM applications a WHERE a.candidate_id = c.id AND a.vacancy_id = ?) AS application_id
     FROM candidates c
     WHERE c.company_id = ? AND c.parse_status = 'ok' AND c.duplicate_of IS NULL
       AND (c.consent_matching = 1 OR EXISTS (SELECT 1 FROM applications a WHERE a.candidate_id = c.id AND a.vacancy_id = ?))`,
    vacancyId, companyId, vacancyId,
  );
}

const MATCH_SCHEMA = S.obj({
  matches: S.arr(S.obj({
    ref: S.str('Namizədin siyahıdakı ref kodu'),
    match_score: S.int('0-100'),
    group: S.enum(['strong', 'potential', 'weak']),
    reason: S.str('Qısa əsaslandırma (peşəkar sübutla)'),
    missing: S.arr(S.str()),
  })),
});

export async function matchForVacancy({ companyId, userId, vacancyId, limit = 15, useAI = true }) {
  const v = one('SELECT * FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId);
  if (!v) throw new AIError('Vakansiya tapılmadı', { status: 404 });
  const pool = eligibleCandidates(companyId, vacancyId)
    .map((c) => ({ c, ...lexicalScore(v, c) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(25, Math.max(limit, 5)));
  if (!pool.length) return { vacancy: { id: v.id, title: v.title }, matches: [], method: 'none', note: 'Uyğun və razılığı olan namizəd tapılmadı.' };

  const base = pool.map(({ c, score, skillHits }, i) => ({
    ref: `C${i + 1}`, candidate_id: c.id, full_name: c.full_name, applied: !!c.application_id, application_id: c.application_id,
    total_experience_years: c.total_experience_years, lexical_score: score, skill_hits: skillHits,
  }));
  if (!useAI) {
    return { vacancy: { id: v.id, title: v.title }, method: 'lexical', matches: base.slice(0, limit).map((b) => ({ ...b, match_score: b.lexical_score, group: b.lexical_score >= 70 ? 'strong' : b.lexical_score >= 40 ? 'potential' : 'weak', reason: `Üst-üstə düşən bacarıqlar: ${b.skill_hits.join(', ') || '—'}`, missing: [] })) };
  }
  const list = pool.map(({ c }, i) => {
    const p = json(c.profile, {});
    return `[C${i + 1}] başlıq: ${p.headline || '—'}; təcrübə: ${c.total_experience_years ?? '?'} il; vəzifələr: ${(p.experience || []).slice(0, 4).map((e) => e.title).join(', ')}; bacarıqlar: ${(p.skills || []).slice(0, 25).join(', ')}; təhsil: ${(p.education || []).map((e) => [e.degree, e.field].filter(Boolean).join(' ')).join(', ')}; dillər: ${(p.languages || []).map((l) => l.language).join(', ')}`;
  }).join('\n');
  const { data } = await aiCall({
    companyId, userId, service: 'matching', tier: 'smart', ref: vacancyId, maxTokens: 6000,
    system: `Sən işə qəbul üzrə uyğunlaşdırma mütəxəssisisən. Hər namizədi vakansiyaya uyğunluğuna görə 0-100 qiymətləndir və qrupla. Cavab Azərbaycan dilində.\n${FAIRNESS_RULES}`,
    prompt: `VAKANSİYA:\n${vacancyBrief(v)}\n\nNAMİZƏDLƏR (anonim):\n${list}\n\nHər ref üçün bir nəticə qaytar.`,
    schema: MATCH_SCHEMA,
  });
  const byRef = Object.fromEntries(data.matches.map((m) => [m.ref, m]));
  const matches = base
    .map((b) => ({ ...b, ...(byRef[b.ref] || { match_score: b.lexical_score, group: 'weak', reason: 'AI nəticəsi yoxdur', missing: [] }) }))
    .sort((a, b) => b.match_score - a.match_score)
    .slice(0, limit);
  return { vacancy: { id: v.id, title: v.title }, method: 'ai', matches, disclaimer: 'AI tövsiyəsidir; yekun qərarı HR verir.' };
}

// Namizəd üçün alternativ vakansiyalar (leksik, pulsuz). Namizədin razılığı yoxdursa yalnız müraciət etdiyi vakansiyalar.
export function alternativeVacancies(companyId, candidateId, limit = 5) {
  const c = one('SELECT * FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId);
  if (!c) throw new AIError('Namizəd tapılmadı', { status: 404 });
  if (!c.consent_matching) return { candidate_id: candidateId, vacancies: [], note: 'Namizədin digər vakansiyalara uyğunlaşdırma razılığı yoxdur.' };
  const applied = new Set(all('SELECT vacancy_id FROM applications WHERE candidate_id = ?', candidateId).map((r) => r.vacancy_id));
  const vacancies = all("SELECT * FROM vacancies WHERE company_id = ? AND status = 'open'", companyId)
    .filter((v) => !applied.has(v.id))
    .map((v) => ({ id: v.id, title: v.title, department: v.department, ...lexicalScore(v, c) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return { candidate_id: candidateId, vacancies };
}
