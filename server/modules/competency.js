// 4.2 AI Competency Map: 10 kompetensiya CV, müsahibə hesabatları, test nəticələri və referans hesabatlarından
// toplanan sübutlarla qiymətləndirilir. Sübut yoxdursa bal verilmir (null).
import { aiCall, FAIRNESS_RULES } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json } from '../db.js';
import { fail, must } from './common.js';
import { vacancyBrief } from './cv.js';
import { candidateResults } from './assessments.js';

export const PROMPT_VERSION = 'comp-map@1';
export const COMPETENCIES = {
  leadership: 'Liderlik',
  communication: 'Ünsiyyət',
  problem_solving: 'Problem həlli',
  analytical_thinking: 'Analitik düşüncə',
  teamwork: 'Komanda işi',
  responsibility: 'Məsuliyyət',
  customer_orientation: 'Müştəri yönümlülük',
  adaptability: 'Adaptasiya',
  decision_making: 'Qərarvermə',
  time_management: 'Vaxtın idarə edilməsi',
};
const SOURCES = ['cv', 'interview', 'assessment', 'reference'];

const ITEM = S.obj({
  score: S.nullable(S.int('0-100; sübut yoxdursa null')),
  confidence: S.enum(['high', 'medium', 'low']),
  rationale: S.str('Qısa əsaslandırma'),
  evidence: S.arr(S.obj({ source: S.enum(SOURCES), ref: S.str('Mənbədəki konkret yer: sual id-si, test istiqaməti, CV bölməsi'), quote: S.str('Qısa sitat və ya fakt') })),
});
const SCHEMA = S.obj({
  competencies: S.obj(Object.fromEntries(Object.keys(COMPETENCIES).map((k) => [k, ITEM]))),
  summary: S.str('HR üçün 3-4 cümləlik ümumi təsvir'),
  development_areas: S.arr(S.str()),
});

// Namizəd haqqında bütün sübutları mətn şəklində toplayır
export function gatherEvidence(companyId, candidateId) {
  const c = must(one('SELECT * FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId), 'Namizəd tapılmadı');
  const p = json(c.profile, {});
  const parts = [];
  const sources = { cv: false, interview: 0, assessment: 0, reference: 0 };
  if (c.cv_text || p.summary) {
    sources.cv = true;
    parts.push(`### CV\nXülasə: ${p.summary || '—'}\nTəcrübə: ${(p.experience || []).map((e) => `${e.title} @ ${e.company || '?'} (${[e.start, e.end].filter(Boolean).join('–')}): ${(e.highlights || []).join('; ')}`).join(' | ')}\nBacarıqlar: ${(p.skills || []).join(', ')}\nSertifikatlar: ${(p.certifications || []).join(', ')}\nNailiyyətlər: ${(p.achievements || []).join('; ')}\n${(c.cv_text || '').slice(0, 6000)}`);
  }
  for (const iv of all("SELECT i.id, i.questions, i.answers, r.scores, r.notes FROM interviews i LEFT JOIN interview_reports r ON r.interview_id = i.id WHERE i.candidate_id = ? AND i.status = 'completed' ORDER BY i.completed_at DESC LIMIT 3", candidateId)) {
    sources.interview++;
    const qs = json(iv.questions, []);
    const ans = Object.fromEntries(json(iv.answers, []).map((a) => [a.question_id, a.answer]));
    parts.push(`### Müsahibə ${iv.id}\n${qs.map((q) => `[${q.id}] S: ${q.question}\nC: ${(ans[q.id] || '—').slice(0, 1500)}`).join('\n')}${iv.scores ? `\nHesabat balları: ${json(iv.scores, []).map((s) => `${s.label}: ${s.score ?? '—'}`).join(', ')}` : ''}`);
  }
  for (const r of candidateResults(companyId, candidateId)) {
    sources.assessment++;
    parts.push(`### Test: ${r.title}\n${(r.result.dimensions || []).map((d) => `${d.label} (${d.kind === 'self_report' ? 'özünüqiymətləndirmə' : 'bacarıq'}): ${d.score ?? '—'}/100`).join('\n')}`);
  }
  for (const ref of all("SELECT id, referee_relation, report FROM reference_checks WHERE candidate_id = ? AND status = 'completed' AND report IS NOT NULL", candidateId)) {
    sources.reference++;
    const rep = json(ref.report, {});
    parts.push(`### Referans ${ref.id} (${ref.referee_relation || 'əlaqə göstərilməyib'})\n${rep.summary || ''}\nGüclü: ${(rep.strengths || []).join('; ')}\nİnkişaf: ${(rep.concerns || []).join('; ')}`);
  }
  return { candidate: c, text: parts.join('\n\n'), sources };
}

export async function buildMap({ companyId, userId, candidateId, vacancyId = null }) {
  const { candidate, text, sources } = gatherEvidence(companyId, candidateId);
  if (!text.trim()) throw fail('Namizəd üzrə qiymətləndirmə üçün məlumat yoxdur (CV, müsahibə, test və ya referans)', 409);
  const v = vacancyId ? must(one('SELECT * FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId), 'Vakansiya tapılmadı') : null;
  const { data, meta } = await aiCall({
    companyId, userId, service: 'competency_map', tier: 'smart', ref: candidateId, maxTokens: 8000,
    system: `Sən kompetensiya qiymətləndirmə mütəxəssisisən. Hər kompetensiya üçün YALNIZ verilmiş mənbələrdəki konkret sübutlara əsaslan və hər sübutun mənbəyini (cv/interview/assessment/reference) göstər. Sübut yoxdursa score=null, confidence=low. Özünüqiymətləndirmə testləri zəif sübutdur. Səs tonu, görünüş və ya şəxsi xüsusiyyətləri nəzərə alma. Cavab Azərbaycan dilində.\n${FAIRNESS_RULES}`,
    prompt: `${v ? `Hədəf vəzifə:\n${vacancyBrief(v)}\n\n` : ''}Kompetensiyalar: ${Object.entries(COMPETENCIES).map(([k, l]) => `${k} (${l})`).join(', ')}\n\nMƏNBƏLƏR:\n${text.slice(0, 90000)}`,
    schema: SCHEMA,
  });
  const comps = Object.entries(COMPETENCIES).map(([key, label]) => ({ key, label, ...data.competencies[key] }));
  const mid = id('cmap');
  run('INSERT INTO competency_maps (id, company_id, candidate_id, vacancy_id, competencies, sources, summary, provider, model, prompt_version, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    mid, companyId, candidate.id, v?.id ?? null, JSON.stringify(comps), JSON.stringify({ ...sources, development_areas: data.development_areas }), data.summary, meta.provider, meta.model, PROMPT_VERSION, userId);
  return getMap(companyId, mid);
}

export function getMap(companyId, mapId) {
  const m = one('SELECT m.*, c.full_name, v.title AS vacancy_title FROM competency_maps m JOIN candidates c ON c.id = m.candidate_id LEFT JOIN vacancies v ON v.id = m.vacancy_id WHERE m.id = ? AND m.company_id = ?', mapId, companyId);
  if (!m) return null;
  const src = json(m.sources, {});
  return { ...m, competencies: json(m.competencies, []), sources: src, development_areas: src.development_areas || [], disclaimer: 'Kompetensiya xəritəsi sübutlara əsaslanan tövsiyədir; yekun qərarı HR verir.' };
}

export function latestMap(companyId, candidateId) {
  const m = one('SELECT id FROM competency_maps WHERE company_id = ? AND candidate_id = ? ORDER BY created_at DESC LIMIT 1', companyId, candidateId);
  return m ? getMap(companyId, m.id) : null;
}

export function listMaps(companyId) {
  return all('SELECT m.id, m.candidate_id, m.vacancy_id, m.created_at, m.competencies, c.full_name, v.title AS vacancy_title FROM competency_maps m JOIN candidates c ON c.id = m.candidate_id LEFT JOIN vacancies v ON v.id = m.vacancy_id WHERE m.company_id = ? ORDER BY m.created_at DESC LIMIT 200', companyId)
    .map((m) => {
      const comps = json(m.competencies, []);
      const scored = comps.filter((x) => x.score != null);
      return { id: m.id, candidate_id: m.candidate_id, full_name: m.full_name, vacancy_title: m.vacancy_title, created_at: m.created_at, scored: scored.length, average: scored.length ? Math.round(scored.reduce((s, x) => s + x.score, 0) / scored.length) : null, competencies: comps.map((x) => ({ key: x.key, score: x.score })) };
    });
}
