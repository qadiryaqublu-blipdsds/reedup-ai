// 11.2 AI Career Assistant və 11.3 AI Interview Preparation — namizəd üçün şəxsi link (/c/:token).
// Şirkət linki yaradır (paket krediti), portal daxilindəki AI çağırışları linkin limitindən (credit_cap) çıxılır.
import { aiCall, aiTranscribe, chargeService } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json } from '../db.js';
import { sha256 } from '../auth.js';
import { newToken, inDays, publicLink, fail, must, shortId, clampStr, isPast, langOf } from './common.js';
import { alternativeVacancies } from './matching.js';
import { vacancyBrief } from './cv.js';
import { selfView as leaveSelfView } from './leave.js';

// Portal daxili istifadə vahidləri (linkin credit_cap limitindən çıxılır)
export const UNITS = { cv_analysis: 2, cv_rewrite: 3, career_plan: 3, prep_questions: 1, prep_feedback: 2, transcribe: 1 };

export function createLink({ companyId, userId, candidateId, targetRole, expiresDays = 30, creditCap = 30 }) {
  must(one('SELECT id FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId), 'Namizəd tapılmadı');
  const lid = id('car');
  chargeService(companyId, 'career_portal', lid, userId);
  const token = newToken();
  run('INSERT INTO career_links (id, company_id, candidate_id, token_hash, target_role, credit_cap, expires_at, created_by) VALUES (?,?,?,?,?,?,?,?)',
    lid, companyId, candidateId, sha256(token), clampStr(targetRole, 160) || null, Math.max(5, Math.min(100, Number(creditCap) || 30)), inDays(expiresDays, 1, 90), userId);
  return { link: publicLink('c', token), career_link: getLink(companyId, lid) };
}

export function getLink(companyId, linkId) {
  const l = must(one('SELECT l.*, c.full_name FROM career_links l JOIN candidates c ON c.id = l.candidate_id WHERE l.id = ? AND l.company_id = ?', linkId, companyId), 'Link tapılmadı');
  const { token_hash, data, ...rest } = l;
  return { ...rest, sessions: all('SELECT id, role, created_at, completed_at FROM prep_sessions WHERE career_link_id = ?', linkId).length };
}
export const listLinks = (companyId) => all('SELECT l.id, l.candidate_id, l.target_role, l.status, l.credit_cap, l.credits_used, l.consent_at, l.expires_at, l.created_at, c.full_name, (SELECT COUNT(*) FROM prep_sessions p WHERE p.career_link_id = l.id) AS sessions FROM career_links l JOIN candidates c ON c.id = l.candidate_id WHERE l.company_id = ? ORDER BY l.created_at DESC', companyId);
export function revokeLink(companyId, linkId) { run("UPDATE career_links SET status = 'revoked' WHERE id = ? AND company_id = ?", linkId, companyId); return { ok: true }; }

function byToken(token) {
  const l = one('SELECT * FROM career_links WHERE token_hash = ?', sha256(String(token)));
  if (!l) throw fail('Link etibarsızdır', 404);
  if (l.status === 'revoked') throw fail('Bu link deaktiv edilib', 410);
  if (isPast(l.expires_at)) { run("UPDATE career_links SET status = 'expired' WHERE id = ?", l.id); throw fail('Linkin müddəti bitib', 410); }
  return l;
}

function requireConsent(l) { if (!l.consent_at) throw fail('Əvvəlcə razılıq verilməlidir', 409); }
function useUnits(l, kind) {
  const u = UNITS[kind] || 1;
  const fresh = one('SELECT credits_used, credit_cap FROM career_links WHERE id = ?', l.id);
  if (fresh.credits_used + u > fresh.credit_cap) throw fail('Bu link üzrə AI istifadə limiti dolub. Şirkətin HR əməkdaşı ilə əlaqə saxlayın.', 402, 'portal_limit');
  run('UPDATE career_links SET credits_used = credits_used + ? WHERE id = ?', u, l.id);
}
// Vahid AI çağırışından əvvəl çıxılır; çağırış uğursuz olarsa geri qaytarılır
async function metered(l, kind, fn) {
  useUnits(l, kind);
  try { return await fn(); } catch (e) {
    run('UPDATE career_links SET credits_used = MAX(0, credits_used - ?) WHERE id = ?', UNITS[kind] || 1, l.id);
    throw e;
  }
}
const saveData = (l, patch) => run('UPDATE career_links SET data = ? WHERE id = ?', JSON.stringify({ ...json(one('SELECT data FROM career_links WHERE id = ?', l.id).data, {}), ...patch }), l.id);

function candidateText(l) {
  const c = one('SELECT full_name, cv_text, profile, total_experience_years FROM candidates WHERE id = ?', l.candidate_id);
  const p = json(c.profile, {});
  return { c, p, text: `Başlıq: ${p.headline || '—'}\nXülasə: ${p.summary || '—'}\nTəcrübə (${c.total_experience_years ?? '?'} il): ${(p.experience || []).map((e) => `${e.title} @ ${e.company || '?'} (${[e.start, e.end].filter(Boolean).join('–')}): ${(e.highlights || []).join('; ')}`).join(' | ')}\nTəhsil: ${(p.education || []).map((e) => [e.degree, e.field, e.institution, e.year].filter(Boolean).join(', ')).join(' | ')}\nBacarıqlar: ${(p.skills || []).join(', ')}\nDillər: ${(p.languages || []).map((x) => `${x.language}${x.level ? ` (${x.level})` : ''}`).join(', ')}\nSertifikatlar: ${(p.certifications || []).join(', ')}\n\nCV mətni:\n${(c.cv_text || '').slice(0, 12000)}` };
}

export function publicCareer(token) {
  const l = byToken(token);
  const company = one('SELECT name FROM companies WHERE id = ?', l.company_id)?.name;
  const c = one('SELECT full_name, consent_matching FROM candidates WHERE id = ?', l.candidate_id);
  const base = { kind: 'career', company, first_name: (c?.full_name || '').split(' ')[0] || null, consent_given: !!l.consent_at, target_role: l.target_role, units_left: l.credit_cap - l.credits_used, units: UNITS, expires_at: l.expires_at };
  if (!l.consent_at) return base;
  const data = json(l.data, {});
  // Namizəd artıq bu şirkətin işçisidirsə, məzuniyyət qalığını da görür
  const employee = one("SELECT id FROM employees WHERE company_id = ? AND candidate_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1", l.company_id, l.candidate_id);
  const open = all("SELECT id, title FROM vacancies WHERE company_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 30", l.company_id);
  return {
    ...base, consent_matching: !!c.consent_matching, analysis: data.analysis || null, cv_draft: data.cv_draft || null, plan: data.plan || null, open_vacancies: open,
    vacancies: c.consent_matching ? alternativeVacancies(l.company_id, l.candidate_id, 5).vacancies : [],
    sessions: all('SELECT id, role, created_at, completed_at FROM prep_sessions WHERE career_link_id = ? ORDER BY created_at DESC', l.id),
    leave: employee ? leaveSelfView(l.company_id, employee.id) : null,
  };
}

export function careerConsent(token, { matching }) {
  const l = byToken(token);
  if (!l.consent_at) run("UPDATE career_links SET consent_at = datetime('now') WHERE id = ?", l.id);
  if (typeof matching === 'boolean') run("UPDATE candidates SET consent_matching = ?, consent_at = datetime('now') WHERE id = ?", matching ? 1 : 0, l.candidate_id);
  return publicCareer(token);
}

function roleBrief(l, vacancyId, role) {
  if (vacancyId) {
    const v = one("SELECT * FROM vacancies WHERE id = ? AND company_id = ? AND status = 'open'", vacancyId, l.company_id);
    if (v) return { title: v.title, brief: vacancyBrief(v) };
  }
  const r = clampStr(role, 160) || l.target_role;
  if (!r) throw fail('Hədəf vəzifəni göstərin');
  return { title: r, brief: `Hədəf vəzifə: ${r}` };
}

const ANALYSIS_SCHEMA = S.obj({
  summary: S.str(), strengths: S.arr(S.str()), weaknesses: S.arr(S.str()), missing_sections: S.arr(S.str()),
  improvements: S.arr(S.obj({ section: S.str(), suggestion: S.str(), example: S.str('Təkmilləşdirilmiş ifadə nümunəsi') })),
  skill_gaps: S.arr(S.obj({ skill: S.str(), why: S.str(), how_to_learn: S.str() })),
});
export async function analyzeCV(token, { vacancyId, role }) {
  const l = byToken(token); requireConsent(l);
  const { text } = candidateText(l);
  const target = roleBrief(l, vacancyId, role);
  const { data } = await metered(l, 'cv_analysis', () => aiCall({
    companyId: l.company_id, service: 'career_ai', tier: 'smart', ref: l.id, maxTokens: 5000,
    system: 'Sən namizədə kömək edən karyera məsləhətçisisən. CV-ni hədəf vəzifəyə görə təhlil et: güclü və zəif tərəflər, çatışmayan bölmələr, konkret təkmilləşdirmə təklifləri nümunə ilə, bacarıq boşluqları və onları necə öyrənmək. CV-də olmayan təcrübəni uydurma. Namizədə "siz" deyə müraciət et. Azərbaycan dilində.',
    prompt: `${target.brief}\n\nCV:\n${text}`,
    schema: ANALYSIS_SCHEMA,
  }));
  const analysis = { ...data, role: target.title, at: new Date().toISOString() };
  saveData(l, { analysis });
  return publicCareer(token);
}

const REWRITE_SCHEMA = S.obj({ cv_text: S.str('Tam, strukturlu CV mətni (bölmələr: Əlaqə, Peşəkar xülasə, Təcrübə, Təhsil, Bacarıqlar, Dillər, Sertifikatlar)'), notes: S.arr(S.str('Namizədin özünün tamamlamalı olduğu yerlər')) });
export async function rewriteCV(token, { role, extra }) {
  const l = byToken(token); requireConsent(l);
  const { text } = candidateText(l);
  const { data } = await metered(l, 'cv_rewrite', () => aiCall({
    companyId: l.company_id, service: 'career_ai', tier: 'smart', ref: l.id, maxTokens: 6000,
    system: 'Sən CV redaktorusan. Namizədin məlumatları əsasında peşəkar, ATS-uyğun CV mətni yaz. YALNIZ verilən faktlardan istifadə et; rəqəm, şirkət, tarix, sertifikat UYDURMA. Məlumat çatışmırsa "[tamamlayın: ...]" yer tutucusu qoy və notes-da göstər. Azərbaycan dilində.',
    prompt: `Hədəf vəzifə: ${clampStr(role, 160) || l.target_role || 'göstərilməyib'}\nNamizədin əlavə qeydləri (yeni məlumat): ${clampStr(extra, 4000) || '—'}\n\n${text}`,
    schema: REWRITE_SCHEMA,
  }));
  saveData(l, { cv_draft: { text: data.cv_text, notes: data.notes, at: new Date().toISOString() } });
  return publicCareer(token);
}

const PLAN_SCHEMA = S.obj({
  current_position: S.str('Hazırkı peşəkar mövqeyin qiymətləndirilməsi'),
  paths: S.arr(S.obj({ role: S.str(), timeframe: S.str(), requirements: S.arr(S.str()) })),
  steps: S.arr(S.obj({ horizon: S.enum(['3 ay', '6 ay', '12 ay', '2-3 il']), action: S.str(), outcome: S.str() })),
  learning: S.arr(S.obj({ topic: S.str(), format: S.str('kurs, sertifikat, layihə, mentorluq'), reason: S.str() })),
});
export async function careerPlan(token, { goal }) {
  const l = byToken(token); requireConsent(l);
  const { text } = candidateText(l);
  const { data } = await metered(l, 'career_plan', () => aiCall({
    companyId: l.company_id, service: 'career_ai', tier: 'smart', ref: l.id, maxTokens: 5000,
    system: 'Sən karyera məsləhətçisisən. Namizədin təcrübəsinə və məqsədinə əsasən real karyera inkişaf planı və peşəkar inkişaf tövsiyələri hazırla. Konkret kurs provayderi adı, qiymət və ya əmək haqqı rəqəmi uydurma. Azərbaycan dilində, "siz" müraciəti ilə.',
    prompt: `Məqsəd: ${clampStr(goal, 1000) || l.target_role || 'göstərilməyib'}\n\n${text}`,
    schema: PLAN_SCHEMA,
  }));
  saveData(l, { plan: { ...data, goal: clampStr(goal, 1000), at: new Date().toISOString() } });
  return publicCareer(token);
}

// ---------- Müsahibəyə hazırlıq / sınaq müsahibəsi ----------
const PQ_SCHEMA = S.obj({ questions: S.arr(S.obj({ category: S.str(), question: S.str(), tip: S.str('Cavab üçün qısa məsləhət') })) });
export async function startPrep(token, { vacancyId, role, language = 'az', count = 5 }) {
  const l = byToken(token); requireConsent(l);
  const target = roleBrief(l, vacancyId, role);
  const lang = langOf(language);
  const { data } = await metered(l, 'prep_questions', () => aiCall({
    companyId: l.company_id, service: 'career_ai', tier: 'fast', ref: l.id, maxTokens: 2500,
    system: `Sən müsahibəyə hazırlaşdıran məşqçisən. Vəzifəyə uyğun ${Math.max(3, Math.min(8, Number(count) || 5))} real müsahibə sualı hazırla (davranış, situasiya, peşəkar). Şəxsi həyat, yaş, ailə barədə sual vermə. Sualları ${lang === 'en' ? 'ingilis' : lang === 'ru' ? 'rus' : 'Azərbaycan'} dilində yaz.`,
    prompt: target.brief,
    schema: PQ_SCHEMA,
  }));
  const pid = id('prep');
  const questions = data.questions.slice(0, 8).map((q) => ({ id: shortId(), category: clampStr(q.category, 60), question: clampStr(q.question, 600), tip: clampStr(q.tip, 400) }));
  run('INSERT INTO prep_sessions (id, company_id, career_link_id, role, language, questions) VALUES (?,?,?,?,?,?)', pid, l.company_id, l.id, target.title, lang, JSON.stringify(questions));
  return getPrep(token, pid);
}

export function getPrep(token, sessionId) {
  const l = byToken(token);
  const s = must(one('SELECT * FROM prep_sessions WHERE id = ? AND career_link_id = ?', sessionId, l.id), 'Sessiya tapılmadı');
  return { ...s, questions: json(s.questions, []), answers: json(s.answers, []), feedback: json(s.feedback, null) };
}

export async function prepTranscribe(token, audio) {
  const l = byToken(token); requireConsent(l);
  if (!audio?.buffer?.length) throw fail('Səs yazısı boşdur');
  const out = await metered(l, 'transcribe', () => aiTranscribe({ companyId: l.company_id, buffer: audio.buffer, mimeType: audio.mimetype || 'audio/webm', language: 'az', ref: l.id }));
  return { transcript: out.text };
}

const FB_SCHEMA = S.obj({
  overall: S.int('0-100 hazırlıq səviyyəsi'),
  answers: S.arr(S.obj({ question_id: S.str(), score: S.int('0-100'), went_well: S.str(), improve: S.str(), better_answer: S.str('Namizədin faktlarına əsaslanan daha yaxşı cavab nümunəsi (STAR)') })),
  top_tips: S.arr(S.str()),
  readiness: S.enum(['ready', 'almost', 'needs_practice']),
});
export async function finishPrep(token, sessionId, answers) {
  const l = byToken(token); requireConsent(l);
  const s = getPrep(token, sessionId);
  const clean = s.questions.map((q) => ({ question_id: q.id, answer: clampStr((Array.isArray(answers) ? answers : []).find((a) => a?.question_id === q.id)?.answer, 5000) }));
  if (!clean.some((a) => a.answer)) throw fail('Ən azı bir suala cavab verin');
  const { data } = await metered(l, 'prep_feedback', () => aiCall({
    companyId: l.company_id, service: 'career_ai', tier: 'smart', ref: l.id, maxTokens: 6000,
    system: 'Sən müsahibə məşqçisisən. Hər cavabı MƏZMUN üzrə qiymətləndir (konkretlik, nümunə, nəticə, vəzifəyə uyğunluq), nəyin yaxşı olduğunu və necə təkmilləşdirməyi yaz, STAR formatında daha yaxşı cavab nümunəsi ver — namizədin söylədiyi faktlardan kənara çıxma, yeni nailiyyət uydurma. Qrammatika və aksent üçün bal azaltma. Azərbaycan dilində, "siz" müraciəti ilə. Bu məşqdir — nəticə işəgötürənə qiymətləndirmə kimi təqdim olunmur.',
    prompt: `Vəzifə: ${s.role}\n\n${s.questions.map((q) => `[${q.id}] S: ${q.question}\nC: ${clean.find((a) => a.question_id === q.id).answer || '(cavab yoxdur)'}`).join('\n\n')}`,
    schema: FB_SCHEMA,
  }));
  run("UPDATE prep_sessions SET answers = ?, feedback = ?, completed_at = datetime('now') WHERE id = ?", JSON.stringify(clean), JSON.stringify(data), s.id);
  return getPrep(token, sessionId);
}
