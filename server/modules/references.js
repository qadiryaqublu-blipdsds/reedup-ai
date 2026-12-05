// 9. AI Reference Check: referans şəxsin məlumatları, namizədin razılığı (link və ya HR təsdiqi), avtomatik sual forması,
// referans şəxsə link/e-poçt, cavabların toplanması və AI hesabatı. Hesabat yekun qərar deyil.
import { aiCall, FAIRNESS_RULES } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json, notify } from '../db.js';
import { sha256 } from '../auth.js';
import { newToken, inDays, publicLink, fail, must, shortId, clampStr, isPast } from './common.js';
import { vacancyBrief } from './cv.js';
import { sendEmail, smtpConfigured } from './email.js';

export const DEFAULT_QUESTIONS = [
  { id: 'q1', type: 'text', q: 'Namizədlə hansı müddətdə və hansı vəzifələrdə birlikdə işləmisiniz? Sizin iş əlaqəniz necə idi?' },
  { id: 'q2', type: 'text', q: 'Namizədin əsas vəzifə öhdəlikləri nələr idi?' },
  { id: 'q3', type: 'text', q: 'Onun ən güclü peşəkar tərəfləri hansılardır? Mümkünsə konkret nümunə göstərin.' },
  { id: 'q4', type: 'text', q: 'Hansı sahələrdə inkişafa ehtiyacı var idi?' },
  { id: 'q5', type: 'rating', q: 'Komanda ilə əməkdaşlığını necə qiymətləndirirsiniz? (1 — zəif, 5 — əla)' },
  { id: 'q6', type: 'rating', q: 'Məsuliyyətini və işləri vaxtında icra etməsini necə qiymətləndirirsiniz? (1 — zəif, 5 — əla)' },
  { id: 'q7', type: 'text', q: 'İmkan olsa, namizədlə yenidən işləyərdinizmi? Niyə?' },
];

const STATUS = { awaiting_consent: 'Namizəd razılığı gözlənilir', ready: 'Göndərilməyə hazır', sent: 'Referans şəxsə göndərilib', completed: 'Cavablandırılıb', declined: 'İmtina edilib', cancelled: 'Ləğv edilib', expired: 'Müddəti bitib' };

function shape(r) {
  if (!r) return null;
  const { candidate_token_hash, referee_token_hash, ...rest } = r;
  return { ...rest, status_label: STATUS[r.status], questions: json(r.questions, []), answers: json(r.answers, []), report: json(r.report, null) };
}

export function getReference(companyId, refId) {
  return shape(one(`SELECT r.*, c.full_name AS candidate_name, c.email AS candidate_email, v.title AS vacancy_title FROM reference_checks r
    JOIN candidates c ON c.id = r.candidate_id LEFT JOIN vacancies v ON v.id = r.vacancy_id WHERE r.id = ? AND r.company_id = ?`, refId, companyId));
}

export function listReferences(companyId, { candidateId } = {}) {
  return all(`SELECT r.id, r.status, r.referee_name, r.referee_company, r.referee_relation, r.created_at, r.completed_at, r.candidate_id, c.full_name AS candidate_name, v.title AS vacancy_title
    FROM reference_checks r JOIN candidates c ON c.id = r.candidate_id LEFT JOIN vacancies v ON v.id = r.vacancy_id
    WHERE r.company_id = ? ${candidateId ? 'AND r.candidate_id = ?' : ''} ORDER BY r.created_at DESC LIMIT 500`, ...[companyId, candidateId].filter(Boolean))
    .map((r) => ({ ...r, status_label: STATUS[r.status] }));
}

export function createReference({ companyId, userId, candidateId, vacancyId, referee, consentMethod, attestation, expiresDays = 14 }) {
  must(one('SELECT id FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId), 'Namizəd tapılmadı');
  if (vacancyId) must(one('SELECT id FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId), 'Vakansiya tapılmadı');
  const name = clampStr(referee?.name, 160);
  if (!name) throw fail('Referans şəxsin adı tələb olunur');
  if (!referee?.email && !referee?.phone) throw fail('Referans şəxsin e-poçtu və ya telefonu tələb olunur');
  if (!['candidate_link', 'hr_attested'].includes(consentMethod)) throw fail('Razılıq üsulu seçilməlidir');
  if (consentMethod === 'hr_attested' && attestation !== true) throw fail('Namizədin yazılı razılığının alındığını təsdiqləyin');
  const rid = id('ref');
  const candToken = consentMethod === 'candidate_link' ? newToken() : null;
  run(`INSERT INTO reference_checks (id, company_id, candidate_id, vacancy_id, referee_name, referee_email, referee_phone, referee_relation, referee_company, questions, status, consent_method, candidate_consent_at, candidate_token_hash, expires_at, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  rid, companyId, candidateId, vacancyId || null, name, clampStr(referee.email, 200) || null, clampStr(referee.phone, 40) || null, clampStr(referee.relation, 120) || null, clampStr(referee.company, 160) || null,
  JSON.stringify(DEFAULT_QUESTIONS), consentMethod === 'hr_attested' ? 'ready' : 'awaiting_consent', consentMethod,
  consentMethod === 'hr_attested' ? new Date().toISOString() : null, candToken ? sha256(candToken) : null, inDays(expiresDays, 3, 30), userId);
  return { reference: getReference(companyId, rid), candidate_link: candToken ? publicLink('r', candToken) : null };
}

const Q_SCHEMA = S.obj({ questions: S.arr(S.obj({ type: S.enum(['text', 'rating']), q: S.str() })) });
export async function tailorQuestions({ companyId, userId, refId }) {
  const r = must(one('SELECT * FROM reference_checks WHERE id = ? AND company_id = ?', refId, companyId), 'Referans tapılmadı');
  if (!['awaiting_consent', 'ready'].includes(r.status)) throw fail('Suallar yalnız göndərilməmişdən əvvəl dəyişdirilə bilər', 409);
  const v = r.vacancy_id ? one('SELECT * FROM vacancies WHERE id = ?', r.vacancy_id) : null;
  const { data } = await aiCall({
    companyId, userId, service: 'reference_questions', tier: 'fast', ref: refId, maxTokens: 2000,
    system: 'Sən referans yoxlaması üçün sual hazırlayırsan. 6-9 qısa, peşəkar sual yaz: əməkdaşlıq müddəti/rol, öhdəliklər, güclü tərəflər nümunə ilə, inkişaf sahələri, komanda işi, məsuliyyət, yenidən işləmə istəyi. 2-3 sual "rating" (1-5) olsun. Şəxsi həyat, sağlamlıq, ailə, yaş, din, siyasi baxış, maaş tarixçəsi haqqında SUAL VERMƏ. Azərbaycan dilində.',
    prompt: `${v ? vacancyBrief(v) : 'Vakansiya göstərilməyib'}\nReferans şəxsin namizədlə əlaqəsi: ${r.referee_relation || 'göstərilməyib'}`,
    schema: Q_SCHEMA,
  });
  const qs = data.questions.slice(0, 10).map((x) => ({ id: shortId(), type: x.type, q: clampStr(x.q, 500) })).filter((x) => x.q);
  if (qs.length < 3) throw fail('AI kifayət qədər sual hazırlamadı', 502);
  run('UPDATE reference_checks SET questions = ? WHERE id = ?', JSON.stringify(qs), refId);
  return getReference(companyId, refId);
}

export function updateQuestions(companyId, refId, questions) {
  const r = must(one('SELECT * FROM reference_checks WHERE id = ? AND company_id = ?', refId, companyId), 'Referans tapılmadı');
  if (!['awaiting_consent', 'ready'].includes(r.status)) throw fail('Suallar yalnız göndərilməmişdən əvvəl dəyişdirilə bilər', 409);
  const qs = (Array.isArray(questions) ? questions : []).map((x) => ({ id: x.id || shortId(), type: x.type === 'rating' ? 'rating' : 'text', q: clampStr(x.q, 500) })).filter((x) => x.q).slice(0, 15);
  if (!qs.length) throw fail('Ən azı bir sual olmalıdır');
  run('UPDATE reference_checks SET questions = ? WHERE id = ?', JSON.stringify(qs), refId);
  return getReference(companyId, refId);
}

// Referans şəxs üçün link yaradılır; SMTP varsa və HR seçibsə e-poçt göndərilir
export async function sendToReferee({ companyId, userId, refId, sendEmail: doSend = false, message }) {
  const r = must(one('SELECT * FROM reference_checks WHERE id = ? AND company_id = ?', refId, companyId), 'Referans tapılmadı');
  if (r.status === 'awaiting_consent') throw fail('Namizədin razılığı hələ alınmayıb', 409);
  if (!['ready', 'sent'].includes(r.status)) throw fail('Bu referans üçün sorğu göndərilə bilməz', 409);
  const token = newToken();
  run("UPDATE reference_checks SET referee_token_hash = ?, status = 'sent' WHERE id = ?", sha256(token), refId);
  const link = publicLink('r', token);
  const company = one('SELECT name FROM companies WHERE id = ?', companyId)?.name;
  const cand = one('SELECT full_name FROM candidates WHERE id = ?', r.candidate_id)?.full_name;
  const subject = `${cand || 'Namizəd'} haqqında referans sorğusu — ${company}`;
  const body = message || `Hörmətli ${r.referee_name},\n\n${cand || 'Namizəd'} ${company} şirkətində vəzifəyə müraciət edib və sizi referans şəxs kimi göstərib. Namizədin razılığı alınıb.\n\nQısa sorğunu (5-7 dəqiqə) bu linkdən doldurmağınızı xahiş edirik:\n${link}\n\nCavablarınız yalnız işə qəbul prosesində istifadə olunacaq.\n\nHörmətlə,\n${company}`;
  let emailed = false;
  if (doSend) {
    if (!smtpConfigured()) throw fail('SMTP qoşulmayıb — linki kopyalayıb özünüz göndərin', 409);
    if (!r.referee_email) throw fail('Referans şəxsin e-poçtu yoxdur', 400);
    await sendEmail({ to: r.referee_email, subject, body, companyId, candidateId: r.candidate_id, related: `reference:${refId}`, userId });
    emailed = true;
  }
  return { reference: getReference(companyId, refId), link, email: { subject, body }, emailed };
}

export function cancelReference(companyId, refId) {
  must(one('SELECT id FROM reference_checks WHERE id = ? AND company_id = ?', refId, companyId), 'Referans tapılmadı');
  run("UPDATE reference_checks SET status = 'cancelled' WHERE id = ? AND status NOT IN ('completed')", refId);
  return getReference(companyId, refId);
}

// ---------- Public: namizəd razılığı və referans şəxsin forması (eyni /r/:token səhifəsi) ----------
function byToken(token) {
  const h = sha256(String(token));
  let r = one('SELECT * FROM reference_checks WHERE candidate_token_hash = ?', h);
  let role = 'candidate';
  if (!r) { r = one('SELECT * FROM reference_checks WHERE referee_token_hash = ?', h); role = 'referee'; }
  if (!r) throw fail('Link etibarsızdır', 404);
  if (r.status === 'cancelled') throw fail('Bu sorğu ləğv edilib', 410);
  if (!['completed', 'declined'].includes(r.status) && isPast(r.expires_at)) {
    run("UPDATE reference_checks SET status = 'expired' WHERE id = ?", r.id);
    throw fail('Linkin müddəti bitib', 410);
  }
  return { r, role };
}

export function publicReference(token) {
  const { r, role } = byToken(token);
  const company = one('SELECT name FROM companies WHERE id = ?', r.company_id)?.name;
  const cand = one('SELECT full_name FROM candidates WHERE id = ?', r.candidate_id)?.full_name;
  const vac = r.vacancy_id ? one('SELECT title FROM vacancies WHERE id = ?', r.vacancy_id)?.title : null;
  const base = { kind: 'reference', role, company, vacancy: vac, status: r.status };
  if (role === 'candidate') {
    return { ...base, candidate_name: cand, referee: { name: r.referee_name, company: r.referee_company, relation: r.referee_relation }, consent_given: !!r.candidate_consent_at };
  }
  return { ...base, candidate_name: cand, referee_name: r.referee_name, consent_given: !!r.referee_consent_at, questions: r.status === 'completed' ? [] : json(r.questions, []) };
}

export function candidateDecision(token, accept) {
  const { r, role } = byToken(token);
  if (role !== 'candidate') throw fail('Bu link namizəd üçün deyil', 403);
  if (r.status !== 'awaiting_consent') return publicReference(token);
  if (accept) {
    run("UPDATE reference_checks SET candidate_consent_at = datetime('now'), status = 'ready' WHERE id = ?", r.id);
    notify(r.company_id, { kind: 'reference_consent', title: 'Namizəd referans yoxlamasına razılıq verdi', body: r.referee_name, link: `#/references/${r.id}`, dedupeKey: `refc:${r.id}` });
  } else {
    run("UPDATE reference_checks SET status = 'declined' WHERE id = ?", r.id);
    notify(r.company_id, { kind: 'reference_declined', title: 'Namizəd referans yoxlamasından imtina etdi', body: r.referee_name, link: `#/references/${r.id}`, dedupeKey: `refd:${r.id}` });
  }
  return publicReference(token);
}

export function refereeConsent(token) {
  const { r, role } = byToken(token);
  if (role !== 'referee') throw fail('Bu link referans şəxs üçün deyil', 403);
  if (r.status !== 'sent') throw fail('Sorğu artıq cavablandırılıb', 409);
  if (!r.referee_consent_at) run("UPDATE reference_checks SET referee_consent_at = datetime('now') WHERE id = ?", r.id);
  return publicReference(token);
}

export function refereeSubmit(token, answers) {
  const { r, role } = byToken(token);
  if (role !== 'referee') throw fail('Bu link referans şəxs üçün deyil', 403);
  if (r.status !== 'sent') throw fail('Sorğu artıq cavablandırılıb', 409);
  if (!r.referee_consent_at) throw fail('Əvvəlcə razılıq verilməlidir', 409);
  const qs = json(r.questions, []);
  const clean = qs.map((q) => {
    const a = (Array.isArray(answers) ? answers : []).find((x) => x?.question_id === q.id);
    if (q.type === 'rating') { const n = Number(a?.rating); return { question_id: q.id, rating: Number.isInteger(n) && n >= 1 && n <= 5 ? n : null, answer: clampStr(a?.answer, 2000) }; }
    return { question_id: q.id, answer: clampStr(a?.answer, 4000) };
  });
  if (!clean.some((a) => a.answer || a.rating)) throw fail('Ən azı bir suala cavab verin');
  run("UPDATE reference_checks SET answers = ?, status = 'completed', completed_at = datetime('now') WHERE id = ?", JSON.stringify(clean), r.id);
  notify(r.company_id, { kind: 'reference_completed', title: 'Referans sorğusu cavablandırıldı', body: r.referee_name, link: `#/references/${r.id}`, dedupeKey: `refdone:${r.id}` });
  generateReport({ companyId: r.company_id, userId: null, refId: r.id }).catch((e) => {
    run('INSERT INTO audit_logs (company_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', r.company_id, 'reference.report_failed', 'reference', r.id, JSON.stringify({ error: e.message }));
  });
  return { submitted: true };
}

const REPORT_SCHEMA = S.obj({
  summary: S.str('HR üçün 3-5 cümləlik xülasə'),
  strengths: S.arr(S.str()),
  concerns: S.arr(S.str('İnkişaf sahələri və ya narahatlıqlar (sitata əsaslanan)')),
  consistency: S.arr(S.obj({ topic: S.str('məs. vəzifə, müddət, öhdəlik'), status: S.enum(['consistent', 'inconsistent', 'unclear']), note: S.str() })),
  follow_up_questions: S.arr(S.str('HR-ın referans şəxsə və ya namizədə verə biləcəyi dəqiqləşdirici suallar')),
  ratings_note: S.str(),
});

export async function generateReport({ companyId, userId, refId }) {
  const r = must(one('SELECT * FROM reference_checks WHERE id = ? AND company_id = ?', refId, companyId), 'Referans tapılmadı');
  if (r.status !== 'completed') throw fail('Referans hələ cavablandırılmayıb', 409);
  const c = one('SELECT full_name, profile FROM candidates WHERE id = ?', r.candidate_id);
  const p = json(c.profile, {});
  const v = r.vacancy_id ? one('SELECT * FROM vacancies WHERE id = ?', r.vacancy_id) : null;
  const qs = json(r.questions, []);
  const ans = json(r.answers, []);
  const qa = qs.map((q) => { const a = ans.find((x) => x.question_id === q.id) || {}; return `S: ${q.q}\n${q.type === 'rating' ? `Qiymət: ${a.rating ?? '—'}/5\n` : ''}C: ${a.answer || '—'}`; }).join('\n\n');
  const { data } = await aiCall({
    companyId, userId, service: 'reference_report', tier: 'smart', ref: refId, maxTokens: 4000,
    system: `Sən referans yoxlamasının nəticələrini HR üçün ümumiləşdirirsən. YALNIZ referans şəxsin cavablarına və CV-dəki iş tarixçəsinə əsaslan. Cavablarla CV arasında uyğunluğu yoxla (vəzifə, müddət, öhdəliklər). İşə qəbul qərarı vermə və ya tövsiyə etmə — yalnız faktları ümumiləşdir. Azərbaycan dilində.\n${FAIRNESS_RULES}`,
    prompt: `${v ? vacancyBrief(v) + '\n\n' : ''}Namizədin CV-dəki iş tarixçəsi: ${(p.experience || []).map((e) => `${e.title} @ ${e.company || '?'} (${[e.start, e.end].filter(Boolean).join('–')})`).join('; ') || 'məlumat yoxdur'}\n\nReferans şəxs: ${r.referee_name}, ${r.referee_relation || 'əlaqə göstərilməyib'}, ${r.referee_company || ''}\n\nCAVABLAR:\n${qa}`,
    schema: REPORT_SCHEMA,
  });
  run('UPDATE reference_checks SET report = ? WHERE id = ?', JSON.stringify({ ...data, created_at: new Date().toISOString(), disclaimer: 'Referans hesabatı tövsiyə xarakterlidir; yekun qərarı HR verir.' }), refId);
  return getReference(companyId, refId);
}

export { smtpConfigured };
