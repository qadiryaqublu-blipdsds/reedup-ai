// 10. AI Exit Interview: avtomatik suallar, mətn və səsli cavab, ayrılma səbəblərinin təsnifatı, iş mühiti/rəhbərlik rəylərinin
// təhlili, departament trendləri, işçi dövriyyəsi hesabatı, risk göstəriciləri. Anonimlik: anonim cavablarda işçi ilə əlaqə
// tamamlandıqdan sonra silinir və departament yalnız ən az 3 cavab olduqda göstərilir.
import { aiCall, aiTranscribe, chargeService } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json, notify } from '../db.js';
import { sha256 } from '../auth.js';
import { newToken, inDays, publicLink, fail, must, shortId, clampStr, isPast, toDate, langOf, avg } from './common.js';

export const MIN_GROUP = 3; // anonimlik üçün minimal qrup ölçüsü
export const REASONS = {
  compensation: 'Əməkhaqqı və kompensasiya', career_growth: 'Karyera inkişafı', management: 'Rəhbərlik', workload: 'İş yükü',
  work_environment: 'İş mühiti və komanda', job_content: 'İşin məzmunu', better_offer: 'Daha yaxşı təklif', relocation_personal: 'Şəxsi səbəblər / köçmə',
  company_stability: 'Şirkətin gələcəyi', other: 'Digər',
};
export const RATINGS = { manager: 'Birbaşa rəhbərlə münasibət', environment: 'İş mühiti', compensation: 'Əməkhaqqı və imtiyazlar', growth: 'İnkişaf imkanları', workload: 'İş yükünün balansı', culture: 'Şirkət mədəniyyəti' };

const QUESTIONS = {
  az: [
    'Şirkətdən ayrılmaq qərarına gəlməyinizin əsas səbəbi nə oldu?',
    'Nə dəyişsəydi, şirkətdə qalmağı düşünərdiniz?',
    'Birbaşa rəhbərinizlə iş münasibətini necə təsvir edərdiniz?',
    'Komandanızda və iş mühitində sizə nə xoş gəlirdi, nə çətinlik yaradırdı?',
    'İnkişaf və öyrənmə imkanları barədə fikriniz nədir?',
    'İş yükü və iş-həyat balansı barədə nə deyə bilərsiniz?',
    'Şirkətə bir tövsiyəniz olsaydı, nə olardı?',
  ],
  en: [
    'What was the main reason for your decision to leave?',
    'What could have changed for you to consider staying?',
    'How would you describe your working relationship with your direct manager?',
    'What did you like and what was difficult in your team and work environment?',
    'What is your view on development and learning opportunities?',
    'What can you say about workload and work-life balance?',
    'If you could give the company one recommendation, what would it be?',
  ],
  ru: [
    'Какова основная причина вашего решения уйти?',
    'Что должно было измениться, чтобы вы остались?',
    'Как бы вы описали рабочие отношения с непосредственным руководителем?',
    'Что вам нравилось и что вызывало трудности в команде и рабочей среде?',
    'Как вы оцениваете возможности для развития и обучения?',
    'Что вы можете сказать о нагрузке и балансе работы и личной жизни?',
    'Если бы вы могли дать компании одну рекомендацию, какой бы она была?',
  ],
};

export function createExit({ companyId, userId, employeeId, department, position, anonymous = true, language = 'az', expiresDays = 14, markLeft = false }) {
  let emp = null;
  if (employeeId) emp = must(one('SELECT * FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  const dept = emp?.department || clampStr(department, 120) || null;
  const pos = emp?.position || clampStr(position, 160) || null;
  const end = emp?.left_at ? toDate(emp.left_at) : new Date();
  const tenure = emp?.start_date ? Math.max(0, Math.round((end - toDate(emp.start_date)) / (30.44 * 86400000))) : null;
  const lang = langOf(language);
  const xid = id('exit');
  chargeService(companyId, 'exit_interview', xid, userId);
  const token = newToken();
  run('INSERT INTO exit_interviews (id, company_id, employee_id, department, position, tenure_months, anonymous, token_hash, language, questions, expires_at, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    xid, companyId, emp?.id ?? null, dept, pos, tenure, anonymous ? 1 : 0, sha256(token), lang, JSON.stringify(QUESTIONS[lang].map((q) => ({ id: shortId(), q }))), inDays(expiresDays, 1, 60), userId);
  if (emp && markLeft && emp.status === 'active') run("UPDATE employees SET status = 'left', left_at = date('now') WHERE id = ?", emp.id);
  return { exit: getExit(companyId, xid), link: publicLink('e', token) };
}

// Anonim cavabda işçinin adı göstərilmir; kiçik qruplarda departament gizlədilir
function shapeForHR(x, deptCounts) {
  const anon = !!x.anonymous;
  const showDept = !anon || (deptCounts[x.department || ''] || 0) >= MIN_GROUP;
  const emp = !anon && x.employee_id ? one('SELECT full_name FROM employees WHERE id = ?', x.employee_id) : null;
  return {
    id: x.id, status: x.status, anonymous: anon, employee_name: anon ? null : emp?.full_name ?? null, department: showDept ? x.department : null, position: anon ? null : x.position,
    tenure_months: anon ? null : x.tenure_months, language: x.language, created_at: x.created_at, completed_at: x.completed_at, expires_at: x.expires_at,
    reason_category: x.reason_category, reason_label: REASONS[x.reason_category] || null,
  };
}

function deptCounts(companyId) {
  return Object.fromEntries(all("SELECT COALESCE(department,'') AS d, COUNT(*) AS n FROM exit_interviews WHERE company_id = ? AND status = 'completed' GROUP BY d", companyId).map((r) => [r.d, r.n]));
}

export function listExits(companyId) {
  const dc = deptCounts(companyId);
  return all('SELECT * FROM exit_interviews WHERE company_id = ? ORDER BY created_at DESC LIMIT 500', companyId).map((x) => shapeForHR(x, dc));
}

export function getExit(companyId, exitId) {
  const x = must(one('SELECT * FROM exit_interviews WHERE id = ? AND company_id = ?', exitId, companyId), 'Exit interview tapılmadı');
  const base = shapeForHR(x, deptCounts(companyId));
  if (x.status !== 'completed') return base;
  const qs = json(x.questions, []);
  const ans = json(x.answers, []);
  return { ...base, ratings: json(x.ratings, {}), rating_labels: RATINGS, qa: qs.map((q) => ({ q: q.q, answer: ans.find((a) => a.question_id === q.id)?.answer || '' })), analysis: json(x.analysis, null) };
}

export function cancelExit(companyId, exitId) {
  must(one('SELECT id FROM exit_interviews WHERE id = ? AND company_id = ?', exitId, companyId), 'Tapılmadı');
  run("UPDATE exit_interviews SET status = 'cancelled' WHERE id = ? AND status != 'completed'", exitId);
  return { ok: true };
}

// ---------- Public ----------
function byToken(token) {
  const x = one('SELECT * FROM exit_interviews WHERE token_hash = ?', sha256(String(token)));
  if (!x) throw fail('Link etibarsızdır', 404);
  if (x.status === 'cancelled') throw fail('Bu sorğu ləğv edilib', 410);
  if (x.status !== 'completed' && isPast(x.expires_at)) { run("UPDATE exit_interviews SET status = 'expired' WHERE id = ?", x.id); throw fail('Linkin müddəti bitib', 410); }
  return x;
}

export function publicExit(token) {
  const x = byToken(token);
  const company = one('SELECT name FROM companies WHERE id = ?', x.company_id)?.name;
  return {
    kind: 'exit', company, status: x.status, anonymous: !!x.anonymous, language: x.language, consent_given: !!x.consent_at,
    min_group: MIN_GROUP, rating_labels: RATINGS,
    questions: x.consent_at && x.status !== 'completed' ? json(x.questions, []) : [],
    answers: x.status === 'completed' ? [] : json(x.answers, []), ratings: x.status === 'completed' ? {} : json(x.ratings, {}),
  };
}

export function exitConsent(token) {
  const x = byToken(token);
  if (x.status === 'completed') throw fail('Sorğu artıq tamamlanıb', 409);
  if (!x.consent_at) run("UPDATE exit_interviews SET consent_at = datetime('now'), status = 'in_progress' WHERE id = ?", x.id);
  return publicExit(token);
}

function cleanAnswers(x, answers, ratings) {
  const qids = new Set(json(x.questions, []).map((q) => q.id));
  const a = (Array.isArray(answers) ? answers : []).filter((v) => v && qids.has(v.question_id)).map((v) => ({ question_id: v.question_id, answer: clampStr(v.answer, 6000), voice: !!v.voice }));
  const r = {};
  for (const k of Object.keys(RATINGS)) { const n = Number(ratings?.[k]); if (Number.isInteger(n) && n >= 1 && n <= 5) r[k] = n; }
  return { a, r };
}

export function saveExitAnswers(token, { answers, ratings }) {
  const x = byToken(token);
  if (!x.consent_at || x.status === 'completed') throw fail('Sorğu aktiv deyil', 409);
  const { a, r } = cleanAnswers(x, answers, ratings);
  run('UPDATE exit_interviews SET answers = ?, ratings = ? WHERE id = ?', JSON.stringify(a), JSON.stringify(r), x.id);
  return { saved: true };
}

// Səsli cavab: səs yalnız mətnə çevrilir və SAXLANILMIR (anonimlik). İşçi mətni təqdimatdan əvvəl redaktə edə bilər.
export async function exitTranscribe(token, audio) {
  const x = byToken(token);
  if (!x.consent_at || x.status === 'completed') throw fail('Sorğu aktiv deyil', 409);
  if (!audio?.buffer?.length) throw fail('Səs yazısı boşdur');
  const out = await aiTranscribe({ companyId: x.company_id, buffer: audio.buffer, mimeType: audio.mimetype || 'audio/webm', language: x.language, ref: x.id });
  return { transcript: out.text };
}

const ANALYSIS_SCHEMA = S.obj({
  reason_category: S.enum(Object.keys(REASONS)),
  secondary_reasons: S.arr(S.enum(Object.keys(REASONS))),
  summary: S.str('2-4 cümləlik xülasə (şəxsi müəyyənedici detallar olmadan)'),
  management_feedback: S.str('Rəhbərliklə bağlı rəyin xülasəsi'),
  environment_feedback: S.str('İş mühiti ilə bağlı rəyin xülasəsi'),
  sentiment: S.enum(['positive', 'neutral', 'negative', 'mixed']),
  risk_flags: S.arr(S.obj({ type: S.enum(['harassment_or_discrimination', 'safety', 'legal_compliance', 'mass_exit_risk', 'manager_issue', 'other']), severity: S.enum(['high', 'medium', 'low']), note: S.str() })),
  retention_suggestions: S.arr(S.str()),
});

export async function submitExit(token, { answers, ratings }) {
  const x = byToken(token);
  if (!x.consent_at) throw fail('Əvvəlcə razılıq verilməlidir', 409);
  if (x.status === 'completed') throw fail('Sorğu artıq tamamlanıb', 409);
  const { a, r } = cleanAnswers(x, answers, ratings);
  if (!a.some((v) => v.answer) && !Object.keys(r).length) throw fail('Ən azı bir suala cavab verin');
  run("UPDATE exit_interviews SET answers = ?, ratings = ?, status = 'completed', completed_at = datetime('now'), employee_id = CASE WHEN anonymous = 1 THEN NULL ELSE employee_id END WHERE id = ?",
    JSON.stringify(a), JSON.stringify(r), x.id);
  analyzeExit(x.company_id, x.id).catch((e) => {
    run('INSERT INTO audit_logs (company_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', x.company_id, 'exit.analysis_failed', 'exit', x.id, JSON.stringify({ error: e.message }));
  });
  return { submitted: true };
}

export async function analyzeExit(companyId, exitId, userId = null) {
  const x = must(one('SELECT * FROM exit_interviews WHERE id = ? AND company_id = ?', exitId, companyId), 'Tapılmadı');
  if (x.status !== 'completed') throw fail('Sorğu tamamlanmayıb', 409);
  const qs = json(x.questions, []); const ans = json(x.answers, []); const rt = json(x.ratings, {});
  const { data } = await aiCall({
    companyId, userId, service: 'exit_interview', tier: 'smart', ref: exitId, maxTokens: 3000, charge: false,
    system: 'Sən exit interview cavablarını təhlil edən HR analitikisən. Ayrılma səbəbini təsnif et, rəhbərlik və iş mühiti rəylərini ümumiləşdir. Xülasədə ad, konkret tarix və ya şəxsi müəyyənedici detal yazma (anonimlik). Təcavüz, ayrı-seçkilik, təhlükəsizlik və ya qanun pozuntusu iddiası varsa risk_flags-də yüksək ciddiyyətlə qeyd et. Cavab Azərbaycan dilində.',
    prompt: `Departament: ${x.department || '—'}; staj: ${x.tenure_months ?? '?'} ay\nQiymətləndirmələr (1-5): ${Object.entries(rt).map(([k, v]) => `${RATINGS[k]}: ${v}`).join(', ') || 'yoxdur'}\n\n${qs.map((q) => `S: ${q.q}\nC: ${ans.find((v) => v.question_id === q.id)?.answer || '—'}`).join('\n\n')}`,
    schema: ANALYSIS_SCHEMA,
  });
  run('UPDATE exit_interviews SET analysis = ?, reason_category = ? WHERE id = ?', JSON.stringify(data), data.reason_category, exitId);
  const high = data.risk_flags.filter((f) => f.severity === 'high');
  notify(companyId, {
    kind: high.length ? 'exit_risk' : 'exit_completed', title: high.length ? `Exit interview: ${high.length} yüksək risk siqnalı` : 'Exit interview tamamlandı',
    body: REASONS[data.reason_category], link: `#/exit/${exitId}`, dedupeKey: `exit:${exitId}`,
  });
  return getExit(companyId, exitId);
}

// ---------- Trendlər, dövriyyə, risklər ----------
export function trends(companyId, { months = 12 } = {}) {
  const m = Math.max(1, Math.min(60, Number(months) || 12));
  const since = new Date(Date.now() - m * 30.44 * 86400000).toISOString().slice(0, 10);
  const done = all("SELECT * FROM exit_interviews WHERE company_id = ? AND status = 'completed' AND completed_at >= ?", companyId, since);
  const byReason = Object.entries(REASONS).map(([k, l]) => ({ key: k, label: l, count: done.filter((x) => x.reason_category === k).length })).filter((r) => r.count);
  const depts = {};
  for (const x of done) (depts[x.department || 'Göstərilməyib'] ??= []).push(x);
  const departments = Object.entries(depts).map(([department, xs]) => {
    if (xs.length < MIN_GROUP) return { department, responses: xs.length, hidden: true };
    const ratings = Object.fromEntries(Object.keys(RATINGS).map((k) => [k, avg(xs.map((x) => json(x.ratings, {})[k]).filter(Boolean).map((v) => v * 20))]));
    const top = Object.entries(xs.reduce((acc, x) => { if (x.reason_category) acc[x.reason_category] = (acc[x.reason_category] || 0) + 1; return acc; }, {})).sort((a, b) => b[1] - a[1])[0];
    return { department, responses: xs.length, hidden: false, top_reason: top ? REASONS[top[0]] : null, ratings };
  });
  // İşçi dövriyyəsi: dövr ərzində ayrılanlar / orta say (təxmini: aktiv + ayrılanlar/2)
  const emps = all('SELECT department, status, left_at, start_date FROM employees WHERE company_id = ?', companyId);
  const leftIn = (e) => e.status === 'left' && e.left_at && e.left_at >= since;
  const turnoverBy = {};
  for (const e of emps) {
    const d = e.department || 'Göstərilməyib';
    turnoverBy[d] ??= { active: 0, left: 0 };
    if (e.status === 'active') turnoverBy[d].active++;
    if (leftIn(e)) turnoverBy[d].left++;
  }
  const rate = (o) => { const avgHead = o.active + o.left / 2; return avgHead ? Math.round(o.left / avgHead * 1000) / 10 : null; };
  const totals = Object.values(turnoverBy).reduce((s, o) => ({ active: s.active + o.active, left: s.left + o.left }), { active: 0, left: 0 });
  const turnover = {
    period_months: m, total_left: totals.left, active: totals.active, rate_pct: rate(totals),
    departments: Object.entries(turnoverBy).map(([department, o]) => ({ department, ...o, rate_pct: rate(o) })).sort((a, b) => (b.rate_pct ?? 0) - (a.rate_pct ?? 0)),
    early_leavers: emps.filter((e) => leftIn(e) && e.start_date && (toDate(e.left_at) - toDate(e.start_date)) < 180 * 86400000).length,
  };
  const flags = done.flatMap((x) => (json(x.analysis, {}).risk_flags || []).map((f) => ({ ...f, department: (depts[x.department || 'Göstərilməyib'] || []).length >= MIN_GROUP ? x.department : null })));
  const risks = [
    ...flags.filter((f) => f.severity === 'high').map((f) => ({ severity: 'high', text: `Yüksək risk siqnalı (${f.type}): ${f.note}`, department: f.department })),
    ...turnover.departments.filter((d) => d.rate_pct != null && d.rate_pct >= 20 && d.left >= 2).map((d) => ({ severity: 'medium', text: `"${d.department}" departamentində dövriyyə ${d.rate_pct}% (${d.left} nəfər)`, department: d.department })),
    ...departments.filter((d) => !d.hidden && d.ratings.manager != null && d.ratings.manager < 50).map((d) => ({ severity: 'medium', text: `"${d.department}": rəhbərliklə münasibət üzrə orta qiymət aşağıdır (${d.ratings.manager}/100)`, department: d.department })),
    ...(turnover.early_leavers >= 2 ? [{ severity: 'medium', text: `${turnover.early_leavers} işçi ilk 6 ayda ayrılıb — onboarding prosesini yoxlayın` }] : []),
  ];
  return { responses: done.length, by_reason: byReason, departments, turnover, risks, min_group: MIN_GROUP };
}

const TREND_SCHEMA = S.obj({ headline: S.str(), findings: S.arr(S.obj({ title: S.str(), detail: S.str(), severity: S.enum(['high', 'medium', 'low']) })), actions: S.arr(S.str()) });
export async function trendInsights({ companyId, userId, months }) {
  const t = trends(companyId, { months });
  if (t.responses < MIN_GROUP) throw fail(`Trend təhlili üçün ən az ${MIN_GROUP} tamamlanmış exit interview lazımdır (anonimlik)`, 409);
  const { data } = await aiCall({
    companyId, userId, service: 'exit_trends', tier: 'smart', maxTokens: 3000,
    system: 'Sən işçi dövriyyəsi üzrə HR analitikisən. YALNIZ verilmiş ümumiləşdirilmiş rəqəmlərə əsaslan; rəqəm uydurma. Fərdi işçini müəyyən etməyə çalışma. Azərbaycan dilində.',
    prompt: JSON.stringify(t),
    schema: TREND_SCHEMA,
  });
  return { ...t, insights: data };
}
