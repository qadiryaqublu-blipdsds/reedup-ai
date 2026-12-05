// 3.4 Interview Question Generator, 3.1 AI Text Interview, 3.5 AI Interview Report
import crypto from 'node:crypto';
import { aiCall, FAIRNESS_RULES, AIError, chargeService, adjustCredits } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { config } from '../config.js';
import { one, all, run, id, json, tx } from '../db.js';
import { vacancyBrief } from './cv.js';
import { webhook } from './webhook.js';
import { sha256 } from '../auth.js';

export const PROMPT_VERSION = { questions: 'iq-gen@1', report: 'iv-report@1' };

export const CATEGORIES = {
  professional: 'Peşəkar biliklər',
  experience: 'İş təcrübəsi',
  situational: 'Situasiya əsaslı',
  problem_solving: 'Problem həlli',
  leadership: 'Liderlik',
  communication: 'Ünsiyyət',
  teamwork: 'Komanda işi',
  analytical: 'Analitik düşüncə',
  decision_making: 'Qərarvermə',
  technical: 'Vəzifəyə xüsusi texniki biliklər',
};

const QUESTION = S.obj({
  category: S.enum(Object.keys(CATEGORIES)),
  question: S.str(),
  look_for: S.str('HR üçün: yaxşı cavabda nə axtarılmalıdır'),
  difficulty: S.enum(['easy', 'medium', 'hard']),
});
const QSET_SCHEMA = S.obj({ questions: S.arr(QUESTION) });

export async function generateQuestions({ companyId, userId, vacancyId, title, categories, count = 10, language = 'az' }) {
  const v = vacancyId ? one('SELECT * FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId) : null;
  if (vacancyId && !v) throw new AIError('Vakansiya tapılmadı', { status: 404 });
  if (!v && !title) throw new AIError('Vakansiya və ya vəzifə adı tələb olunur', { status: 400 });
  const cats = (categories?.length ? categories : Object.keys(CATEGORIES)).filter((c) => CATEGORIES[c]);
  const n = Math.max(3, Math.min(25, Number(count) || 10));
  const { data } = await aiCall({
    companyId, userId, service: 'questions_generate', tier: 'smart', ref: vacancyId, maxTokens: 8000,
    system: `Sən struktur müsahibə üzrə ekspertsən. Vəzifəyə uyğun, açıq, davranış və situasiya əsaslı suallar hazırla. Şəxsi həyat, yaş, ailə, sağlamlıq, din, siyasi baxış haqqında sual VERMƏ. Sualları ${language === 'en' ? 'ingilis' : language === 'ru' ? 'rus' : 'Azərbaycan'} dilində yaz.`,
    prompt: `${v ? vacancyBrief(v) : `Vəzifə: ${title}`}\n\nKateqoriyalar: ${cats.map((c) => `${c} (${CATEGORIES[c]})`).join(', ')}\nSual sayı: ${n}. Kateqoriyalar arasında balanslı payla.`,
    schema: QSET_SCHEMA,
  });
  const questions = data.questions.slice(0, n).map((q) => ({ id: crypto.randomUUID().slice(0, 8), ...q }));
  const qsId = id('qs');
  run('INSERT INTO question_sets (id, company_id, vacancy_id, title, language, questions, created_by) VALUES (?,?,?,?,?,?,?)',
    qsId, companyId, v?.id ?? null, `${v?.title ?? title} — müsahibə sualları`, language, JSON.stringify(questions), userId);
  return getQuestionSet(companyId, qsId);
}

export function getQuestionSet(companyId, qsId) {
  const q = one('SELECT * FROM question_sets WHERE id = ? AND company_id = ?', qsId, companyId);
  return q ? { ...q, questions: json(q.questions, []) } : null;
}

// HR sualları redaktə edir / silir / əlavə edir
export function updateQuestionSet(companyId, qsId, { title, questions }) {
  const q = getQuestionSet(companyId, qsId);
  if (!q) throw new AIError('Sual dəsti tapılmadı', { status: 404 });
  if (!Array.isArray(questions) || !questions.length) throw new AIError('Ən azı bir sual olmalıdır', { status: 400 });
  const cleanQ = questions.map((x) => ({
    id: x.id || crypto.randomUUID().slice(0, 8),
    category: CATEGORIES[x.category] ? x.category : 'professional',
    question: String(x.question || '').trim().slice(0, 1000),
    look_for: String(x.look_for || '').slice(0, 1000),
    difficulty: ['easy', 'medium', 'hard'].includes(x.difficulty) ? x.difficulty : 'medium',
  })).filter((x) => x.question);
  run("UPDATE question_sets SET title = ?, questions = ?, updated_at = datetime('now') WHERE id = ?", title || q.title, JSON.stringify(cleanQ), qsId);
  return getQuestionSet(companyId, qsId);
}

// ---------- Text Interview ----------
export const MODES = { text: 'Yazılı', voice: 'Səsli', video: 'Video', whatsapp: 'WhatsApp' };
const MODE_SERVICE = { voice: 'voice_interview', video: 'video_interview', whatsapp: 'whatsapp_interview' };

export function createInterview({ companyId, userId, candidateId, vacancyId, questionSetId, expiresDays = 7, timeLimitMin = null, mode = 'text', maxFollowups = 0, answerLimitSec = null }) {
  const c = one('SELECT id, full_name, email FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId);
  if (!c) throw new AIError('Namizəd tapılmadı', { status: 404 });
  const qs = getQuestionSet(companyId, questionSetId);
  if (!qs) throw new AIError('Sual dəsti tapılmadı', { status: 404 });
  if (!MODES[mode]) throw new AIError('Naməlum müsahibə formatı', { status: 400 });
  if (mode === 'whatsapp' && (
    !config.whatsapp.accessToken || !config.whatsapp.appSecret || !config.whatsapp.verifyToken
    || !config.whatsapp.phoneNumberId || config.whatsapp.businessNumber.length < 8 || config.whatsapp.businessNumber.length > 15
  )) {
    throw new AIError('WhatsApp Cloud API tam konfiqurasiya edilməyib', { status: 503, code: 'whatsapp_not_configured' });
  }
  const vId = vacancyId || qs.vacancy_id || null;
  const app = vId ? one('SELECT id FROM applications WHERE candidate_id = ? AND vacancy_id = ?', candidateId, vId) : null;
  const token = crypto.randomBytes(24).toString('base64url');
  const ivId = id('iv');
  const expires = new Date(Date.now() + Math.max(1, Math.min(30, expiresDays)) * 86400000).toISOString();
  const followups = mode === 'text' || mode === 'whatsapp' ? 0 : Math.max(0, Math.min(5, Number(maxFollowups) || 0));
  const limitSec = mode === 'text' || mode === 'whatsapp' ? null : Math.max(30, Math.min(600, Number(answerLimitSec) || 180));
  // Səsli/video müsahibə paket qiymətinə daxildir (transkripsiya, əlavə suallar, hesabat)
  if (MODE_SERVICE[mode]) chargeService(companyId, MODE_SERVICE[mode], ivId, userId);
  run(
    'INSERT INTO interviews (id, company_id, candidate_id, vacancy_id, application_id, question_set_id, questions, token_hash, language, time_limit_min, expires_at, created_by, mode, max_followups, answer_limit_sec) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    ivId, companyId, candidateId, vId, app?.id ?? null, qs.id, JSON.stringify(qs.questions.map(({ id: qid, category, question }) => ({ id: qid, category, question }))),
    sha256(token), qs.language, timeLimitMin, expires, userId, mode, followups, limitSec,
  );
  return { interview: getInterview(companyId, ivId), link: interviewLink(token), token };
}

// Ləğv: namizəd hələ başlamayıbsa səsli/video paket krediti geri qaytarılır
export function cancelInterview(companyId, userId, ivId) {
  const iv = one('SELECT * FROM interviews WHERE id = ? AND company_id = ?', ivId, companyId);
  if (!iv) throw new AIError('Müsahibə tapılmadı', { status: 404 });
  if (iv.status === 'completed') throw new AIError('Tamamlanmış müsahibə ləğv edilə bilməz', { status: 409 });
  if (iv.status === 'cancelled') return getInterview(companyId, ivId);
  run("UPDATE interviews SET status = 'cancelled' WHERE id = ?", ivId);
  let refunded = 0;
  if (MODE_SERVICE[iv.mode] && !iv.consent_at) {
    refunded = config.credits.cost[MODE_SERVICE[iv.mode]] || 0;
    if (refunded) adjustCredits(companyId, refunded, `refund:${MODE_SERVICE[iv.mode]}`, ivId, userId);
  }
  return { ...getInterview(companyId, ivId), refunded };
}

export const interviewLink = (token) => `${config.publicUrl}${config.basePath}/i/${token}`;

export function getInterview(companyId, ivId) {
  const iv = one(
    `SELECT i.*, c.full_name AS candidate_name, c.email AS candidate_email, v.title AS vacancy_title
     FROM interviews i JOIN candidates c ON c.id = i.candidate_id LEFT JOIN vacancies v ON v.id = i.vacancy_id
     WHERE i.id = ? AND i.company_id = ?`, ivId, companyId);
  if (!iv) return null;
  const { token_hash, ...rest } = iv;
  const report = one('SELECT * FROM interview_reports WHERE interview_id = ?', ivId);
  const media = ['voice', 'video'].includes(iv.mode) ? all('SELECT id, question_id, kind, mime, size, duration_sec, transcript_status FROM interview_media WHERE interview_id = ? ORDER BY created_at', ivId) : [];
  return { ...rest, mode_label: MODES[iv.mode] || iv.mode, questions: json(iv.questions, []), answers: json(iv.answers, []), media, report: report ? formatReport(report) : null };
}

// Namizəd tərəfi (token ilə)
function byToken(token) {
  const iv = one('SELECT * FROM interviews WHERE token_hash = ?', sha256(String(token)));
  if (!iv) throw new AIError('Müsahibə linki etibarsızdır', { status: 404 });
  if (iv.status === 'cancelled') throw new AIError('Bu müsahibə ləğv edilib', { status: 410 });
  if (iv.status !== 'completed' && iv.expires_at && new Date(iv.expires_at) < new Date()) {
    run("UPDATE interviews SET status = 'expired' WHERE id = ?", iv.id);
    throw new AIError('Müsahibə linkinin müddəti bitib', { status: 410 });
  }
  return iv;
}

export function findInterviewForChannel(token, channel) {
  const iv = byToken(token);
  if (iv.mode !== channel) throw new AIError('Müsahibə kanalı uyğun gəlmir', { status: 400 });
  return iv;
}

export function channelInterviewById(interviewId, channel) {
  const iv = one('SELECT * FROM interviews WHERE id = ?', interviewId);
  if (!iv || iv.mode !== channel) throw new AIError('Müsahibə tapılmadı', { status: 404 });
  if (iv.status === 'cancelled') throw new AIError('Bu müsahibə ləğv edilib', { status: 410 });
  if (iv.status !== 'completed' && iv.expires_at && new Date(iv.expires_at) < new Date()) {
    run("UPDATE interviews SET status = 'expired' WHERE id = ?", iv.id);
    throw new AIError('Müsahibə linkinin müddəti bitib', { status: 410 });
  }
  return iv;
}

export function acceptChannelConsent(interviewId, channel) {
  const iv = channelInterviewById(interviewId, channel);
  if (iv.status === 'completed') throw new AIError('Müsahibə artıq tamamlanıb', { status: 409 });
  if (!iv.consent_at) run("UPDATE interviews SET consent_at = datetime('now'), status = 'in_progress', started_at = datetime('now') WHERE id = ?", iv.id);
  return channelInterviewById(interviewId, channel);
}

export function saveChannelAnswer(interviewId, channel, questionId, answer) {
  const iv = channelInterviewById(interviewId, channel);
  if (!iv.consent_at) throw new AIError('Əvvəlcə razılıq verilməlidir', { status: 409 });
  if (iv.status === 'completed') throw new AIError('Müsahibə artıq tamamlanıb', { status: 409 });
  const questions = json(iv.questions, []);
  if (!questions.some((q) => q.id === questionId)) throw new AIError('Sual tapılmadı', { status: 400 });
  const answers = json(iv.answers, []);
  const value = String(answer ?? '').trim().slice(0, 8000);
  if (!value) throw new AIError('Cavab boş ola bilməz', { status: 400 });
  const index = answers.findIndex((a) => a.question_id === questionId);
  if (index < 0) answers.push({ question_id: questionId, answer: value });
  else answers[index] = { question_id: questionId, answer: value };
  run('UPDATE interviews SET answers = ? WHERE id = ?', JSON.stringify(answers), iv.id);
  return { questions, answers };
}

export function publicInterview(token) {
  const iv = byToken(token);
  const company = one('SELECT name FROM companies WHERE id = ?', iv.company_id);
  const v = iv.vacancy_id ? one('SELECT title FROM vacancies WHERE id = ?', iv.vacancy_id) : null;
  const c = one('SELECT full_name FROM candidates WHERE id = ?', iv.candidate_id);
  return {
    company: company?.name, vacancy: v?.title ?? null, candidate_first_name: (c?.full_name || '').split(' ')[0] || null,
    status: iv.status, consent_given: !!iv.consent_at, language: iv.language, time_limit_min: iv.time_limit_min,
    started_at: iv.started_at, expires_at: iv.expires_at,
    mode: iv.mode, answer_limit_sec: iv.answer_limit_sec, max_followups: iv.max_followups,
    whatsapp_link: iv.mode === 'whatsapp' && config.whatsapp.businessNumber
      ? `https://wa.me/${config.whatsapp.businessNumber}?text=${encodeURIComponent(`START ${token}`)}`
      : null,
    questions: iv.consent_at ? json(iv.questions, []).map(({ id: qid, question, followup_of }) => ({ id: qid, question, followup: !!followup_of })) : [],
    question_count: json(iv.questions, []).filter((q) => !q.followup_of).length,
    // səsli/video rejimdə namizədə yalnız hansı suallara cavab verildiyi göstərilir (transkript göstərilmir)
    answers: iv.status === 'completed' ? [] : iv.mode === 'text' ? json(iv.answers, []) : json(iv.answers, []).map((a) => ({ question_id: a.question_id, answered: true })),
  };
}

export function giveConsent(token) {
  const iv = byToken(token);
  if (iv.status === 'completed') throw new AIError('Müsahibə artıq tamamlanıb', { status: 409 });
  if (!iv.consent_at) run("UPDATE interviews SET consent_at = datetime('now'), status = 'in_progress', started_at = datetime('now') WHERE id = ?", iv.id);
  return publicInterview(token);
}

function sanitizeAnswers(iv, answers) {
  const qids = new Set(json(iv.questions, []).map((q) => q.id));
  return (Array.isArray(answers) ? answers : [])
    .filter((a) => a && qids.has(a.question_id))
    .map((a) => ({ question_id: a.question_id, answer: String(a.answer ?? '').slice(0, 8000) }));
}

export function saveAnswers(token, answers) {
  const iv = byToken(token);
  if (!iv.consent_at) throw new AIError('Əvvəlcə razılıq verilməlidir', { status: 409 });
  if (iv.status === 'completed') throw new AIError('Müsahibə artıq tamamlanıb', { status: 409 });
  run('UPDATE interviews SET answers = ? WHERE id = ?', JSON.stringify(sanitizeAnswers(iv, answers)), iv.id);
  return { saved: true };
}

function completeInterview(iv, clean) {
  if (iv.status === 'completed') return { submitted: true, alreadyCompleted: true };
  if (clean.filter((a) => a.answer.trim().length > 0).length === 0) throw new AIError('Ən azı bir suala cavab verin', { status: 400 });
  if (iv.time_limit_min && iv.started_at && Date.now() - new Date(iv.started_at + 'Z').getTime() > (iv.time_limit_min + 2) * 60000) {
    // vaxt bitdikdən sonra da cavablar qəbul olunur, amma qeyd edilir
    clean.push({ question_id: '_meta', answer: 'Vaxt limiti keçilib' });
  }
  tx(() => {
    run("UPDATE interviews SET answers = ?, status = 'completed', completed_at = datetime('now') WHERE id = ?", JSON.stringify(clean), iv.id);
    if (iv.application_id) {
      const app = one('SELECT stage FROM applications WHERE id = ?', iv.application_id);
      if (app && ['applied', 'screened', 'shortlisted'].includes(app.stage)) {
        run("UPDATE applications SET stage = 'interview', updated_at = datetime('now') WHERE id = ?", iv.application_id);
        run('INSERT INTO stage_events (company_id, application_id, from_stage, to_stage) VALUES (?,?,?,?)', iv.company_id, iv.application_id, app.stage, 'interview');
      }
    }
  });
  // Hesabat fon rejimində hazırlanır; xəta olarsa HR panelindən yenidən başladıla bilər.
  generateReport({ companyId: iv.company_id, userId: null, interviewId: iv.id }).catch((e) => {
    run('INSERT INTO audit_logs (company_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', iv.company_id, 'interview.report_failed', 'interview', iv.id, JSON.stringify({ error: e.message }));
  });
  return { submitted: true };
}

export async function submitInterview(token, answers) {
  const iv = byToken(token);
  if (!iv.consent_at) throw new AIError('Əvvəlcə razılıq verilməlidir', { status: 409 });
  if (iv.status === 'completed') throw new AIError('Müsahibə artıq tamamlanıb', { status: 409 });
  // Səsli/video rejimdə cavablar serverdə saxlanılan transkriptlərdir (namizəd mətni dəyişə bilməz)
  const clean = iv.mode === 'text' ? sanitizeAnswers(iv, answers) : json(iv.answers, []);
  if (['voice', 'video'].includes(iv.mode) && one("SELECT 1 FROM interview_media WHERE interview_id = ? AND kind = 'audio' AND transcript_status = 'pending'", iv.id)) {
    throw new AIError('Cavablar hələ emal olunur, bir neçə saniyə sonra yenidən cəhd edin', { status: 409 });
  }
  return completeInterview(iv, clean);
}

export function completeChannelInterview(interviewId, channel) {
  const iv = channelInterviewById(interviewId, channel);
  if (!iv.consent_at) throw new AIError('Əvvəlcə razılıq verilməlidir', { status: 409 });
  const clean = json(iv.answers, []);
  const required = json(iv.questions, []).filter((q) => !q.followup_of).map((q) => q.id);
  if (required.some((qid) => !clean.some((a) => a.question_id === qid && String(a.answer || '').trim()))) {
    throw new AIError('Bütün müsahibə sualları cavablandırılmalıdır', { status: 409 });
  }
  return completeInterview(iv, clean);
}

// ---------- Report ----------
export const COMPETENCIES = {
  professional_knowledge: 'Peşəkar biliklər',
  communication: 'Ünsiyyət',
  problem_solving: 'Problem həlli',
  leadership: 'Liderlik',
  analytical_thinking: 'Analitik düşüncə',
};
const comp = S.obj({
  score: S.nullable(S.int('0-100; kifayət qədər sübut yoxdursa null')),
  rationale: S.str(),
  evidence_question_ids: S.arr(S.str('Bu qiymətə əsas olan sualların id-ləri')),
});
const REPORT_SCHEMA = S.obj({
  competencies: S.obj(Object.fromEntries(Object.keys(COMPETENCIES).map((k) => [k, comp]))),
  answer_notes: S.arr(S.obj({ question_id: S.str(), note: S.str('Cavabın məzmunu üzrə qısa qeyd'), quality: S.enum(['strong', 'adequate', 'weak', 'no_answer']) })),
  strengths: S.arr(S.str()),
  improvements: S.arr(S.str()),
  next_questions: S.arr(S.str('Növbəti (canlı) müsahibə üçün tövsiyə olunan sual')),
  recommendation: S.enum(['strong_yes', 'yes', 'maybe', 'no']),
  summary: S.str('HR üçün yekun qiymətləndirmə (3-5 cümlə)'),
});

export async function generateReport({ companyId, userId, interviewId }) {
  const iv = one('SELECT * FROM interviews WHERE id = ? AND company_id = ?', interviewId, companyId);
  if (!iv) throw new AIError('Müsahibə tapılmadı', { status: 404 });
  if (iv.status !== 'completed') throw new AIError('Müsahibə hələ tamamlanmayıb', { status: 409 });
  const v = iv.vacancy_id ? one('SELECT * FROM vacancies WHERE id = ?', iv.vacancy_id) : null;
  const qs = json(iv.questions, []);
  const ans = Object.fromEntries(json(iv.answers, []).map((a) => [a.question_id, a.answer]));
  const transcript = qs.map((q) => `[${q.id}] (${CATEGORIES[q.category] || q.category}${q.followup_of ? `, ${q.followup_of} sualına əlavə sual` : ''}) SUAL: ${q.question}\nCAVAB: ${(ans[q.id] || '').trim() || '(cavab yoxdur)'}`).join('\n\n');
  const spoken = ['voice', 'video', 'phone'].includes(iv.mode)
    ? '\nCavablar səs yazısından avtomatik mətnə çevrilib: tələffüz, transkripsiya xətaları, pauzalar, səs tonu, aksent, emosiya və danışıq tərzi QİYMƏTLƏNDİRİLMİR — yalnız deyilən fikirlərin məzmunu.'
    : '';

  const { data, meta } = await aiCall({
    // səsli/video müsahibədə hesabat paket qiymətinə daxildir
    companyId, userId, service: 'interview_report', tier: 'smart', ref: interviewId, maxTokens: 8000, charge: iv.mode === 'text',
    system: `Sən struktur müsahibə cavablarını qiymətləndirən HR ekspertisən. Yalnız cavabların MƏZMUNUNA əsaslan; yazı üslubu, qrammatika və dil səviyyəsi peşəkar biliyə aid deyilsə bal azaltma. Hər kompetensiya üçün hansı sualların cavabına əsaslandığını göstər. Sübut yoxdursa score=null qoy. Cavab Azərbaycan dilində.${spoken}\n${FAIRNESS_RULES}`,
    prompt: `${v ? vacancyBrief(v) : 'Vakansiya göstərilməyib'}\n\nMÜSAHİBƏ TRANSKRİPTİ:\n${transcript.slice(0, 80000)}`,
    schema: REPORT_SCHEMA,
  });
  const scored = Object.values(data.competencies).map((c) => c.score).filter((s) => typeof s === 'number');
  const overall = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null;
  const scores = Object.entries(COMPETENCIES).map(([key, label]) => ({ key, label, ...data.competencies[key] }));
  tx(() => {
    run('DELETE FROM interview_reports WHERE interview_id = ?', interviewId);
    run(
      'INSERT INTO interview_reports (id, company_id, interview_id, overall, scores, strengths, improvements, notes, next_questions, evidence, recommendation, provider, model, prompt_version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id('rep'), companyId, interviewId, overall, JSON.stringify(scores), JSON.stringify(data.strengths), JSON.stringify(data.improvements),
      JSON.stringify(data.answer_notes), JSON.stringify(data.next_questions), JSON.stringify({ summary: data.summary }), data.recommendation,
      meta.provider, meta.model, PROMPT_VERSION.report,
    );
  });
  const result = getInterview(companyId, interviewId);
  webhook(companyId, 'interview.report_ready', { interview_id: interviewId, candidate_id: iv.candidate_id, vacancy_id: iv.vacancy_id, overall, recommendation: data.recommendation });
  return result;
}

const REC_LABEL = { strong_yes: 'Güclü tövsiyə', yes: 'Tövsiyə olunur', maybe: 'Əlavə yoxlama lazımdır', no: 'Tövsiyə olunmur' };
function formatReport(r) {
  return {
    overall: r.overall, scores: json(r.scores, []), strengths: json(r.strengths, []), improvements: json(r.improvements, []),
    answer_notes: json(r.notes, []), next_questions: json(r.next_questions, []), summary: json(r.evidence, {}).summary,
    recommendation: r.recommendation, recommendation_label: REC_LABEL[r.recommendation],
    provider: r.provider, model: r.model, prompt_version: r.prompt_version, created_at: r.created_at,
    disclaimer: 'AI tövsiyəsi yekun işə qəbul qərarı deyil. Qərarı HR verir.',
  };
}

export function listInterviews(companyId, { vacancyId, status } = {}) {
  return all(
    `SELECT i.id, i.status, i.mode, i.created_at, i.completed_at, i.expires_at, c.full_name AS candidate_name, v.title AS vacancy_title, i.vacancy_id, i.candidate_id,
            r.overall, r.recommendation
     FROM interviews i JOIN candidates c ON c.id = i.candidate_id LEFT JOIN vacancies v ON v.id = i.vacancy_id
     LEFT JOIN interview_reports r ON r.interview_id = i.id
     WHERE i.company_id = ? ${vacancyId ? 'AND i.vacancy_id = ?' : ''} ${status ? 'AND i.status = ?' : ''}
     ORDER BY i.created_at DESC LIMIT 500`,
    ...[companyId, vacancyId, status].filter(Boolean),
  );
}
