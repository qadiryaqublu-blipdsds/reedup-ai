// 4.1 AI Psychometric Assessment: hazır kitabxana + AI ilə sual hazırlanması (HR təsdiqi ilə), müddət limiti,
// serverdə avtomatik hesablanma, HR hesabatı və namizədlərin müqayisəsi. Nəticə təkbaşına işə qəbul qərarı deyil.
import crypto from 'node:crypto';
import { aiCall, chargeService, adjustCredits } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { config } from '../config.js';
import { one, all, run, id, json, tx } from '../db.js';
import { sha256 } from '../auth.js';
import { DIMENSIONS, LIBRARY, LIKERT_LABELS } from './assessment-library.js';
import { newToken, inDays, publicLink, fail, must, shortId, clampStr, toDate, avg } from './common.js';
import { vacancyBrief } from './cv.js';

export { DIMENSIONS, LIKERT_LABELS };
const GRACE_SEC = 30;
export const VALIDATION_NOTE = 'Bu testlər peşəkar psixometrik validasiyadan keçməyib. Nəticələr yalnız əlavə məlumat kimi istifadə olunmalı, təkbaşına işə qəbul qərarı üçün əsas götürülməməlidir.';

// Kitabxana testləri şirkət üçün ilk müraciətdə "approved" kimi yaradılır
function ensureLibrary(companyId) {
  for (const t of LIBRARY) {
    if (one('SELECT id FROM assessment_tests WHERE company_id = ? AND library_key = ?', companyId, t.key)) continue;
    run("INSERT INTO assessment_tests (id, company_id, library_key, title, description, dimensions, items, time_limit_min, status, source) VALUES (?,?,?,?,?,?,?,?,'approved','library')",
      id('tst'), companyId, t.key, t.title, t.description, JSON.stringify(t.dimensions), JSON.stringify(t.items), t.time_limit_min);
  }
}

const shape = (t, withItems = false) => ({
  id: t.id, title: t.title, description: t.description, library_key: t.library_key, source: t.source, status: t.status,
  time_limit_min: t.time_limit_min, dimensions: json(t.dimensions, []).map((d) => ({ key: d, label: DIMENSIONS[d] || d })),
  item_count: json(t.items, []).length, approved_at: t.approved_at, created_at: t.created_at,
  ...(withItems ? { items: json(t.items, []) } : {}),
});

export function listTests(companyId) {
  ensureLibrary(companyId);
  return all("SELECT t.*, (SELECT COUNT(*) FROM assessment_invites i WHERE i.test_id = t.id) AS invites, (SELECT COUNT(*) FROM assessment_invites i WHERE i.test_id = t.id AND i.status = 'completed') AS completed FROM assessment_tests t WHERE t.company_id = ? AND t.status != 'archived' ORDER BY t.source = 'library' DESC, t.created_at DESC", companyId)
    .map((t) => ({ ...shape(t), invites: t.invites, completed: t.completed }));
}

export function getTest(companyId, testId) {
  return shape(must(one('SELECT * FROM assessment_tests WHERE id = ? AND company_id = ?', testId, companyId), 'Test tapılmadı'), true);
}

// ---------- AI ilə test hazırlanması (qaralama; HR yoxlayıb təsdiqləməlidir) ----------
const GEN_SCHEMA = S.obj({
  title: S.str(),
  items: S.arr(S.obj({
    dim: S.enum(Object.keys(DIMENSIONS).filter((d) => !['work_style', 'teamwork', 'leadership', 'time_management'].includes(d))),
    q: S.str('Sual mətni'),
    options: S.arr(S.str(), '4 cavab variantı'),
    answer: S.int('Düzgün variantın indeksi (0-3)'),
    explanation: S.str('HR üçün: niyə bu cavab düzgündür'),
  })),
});

export async function generateTest({ companyId, userId, vacancyId, role, dimensions, count = 12, timeLimitMin = 20 }) {
  const v = vacancyId ? one('SELECT * FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId) : null;
  if (!v && !role) throw fail('Vakansiya və ya vəzifə adı tələb olunur');
  const dims = (dimensions?.length ? dimensions : ['logical', 'numerical', 'analytical', 'situational', 'problem_solving'])
    .filter((d) => DIMENSIONS[d] && !['work_style', 'teamwork', 'leadership', 'time_management'].includes(d));
  if (!dims.length) throw fail('Ən azı bir bilik/bacarıq istiqaməti seçin (iş üslubu sualları yalnız hazır kitabxanadadır)');
  const n = Math.max(4, Math.min(30, Number(count) || 12));
  const { data } = await aiCall({
    companyId, userId, service: 'assessment_generate', tier: 'smart', ref: vacancyId, maxTokens: 8000,
    system: 'Sən iş yerində qiymətləndirmə testləri hazırlayan mütəxəssissən. Hər sualın 4 variantı və YALNIZ BİR birmənalı düzgün cavabı olmalıdır. Hesablama suallarında cavabı yoxla. Mədəni, gender, yaş və ya dil üstünlüyü yaradan məzmundan çəkin. Azərbaycan dilində yaz.',
    prompt: `${v ? vacancyBrief(v) : `Vəzifə: ${role}`}\n\nİstiqamətlər: ${dims.map((d) => `${d} (${DIMENSIONS[d]})`).join(', ')}\nSual sayı: ${n}, istiqamətlər arasında balanslı.`,
    schema: GEN_SCHEMA,
  });
  const items = data.items.slice(0, n)
    .filter((it) => Array.isArray(it.options) && it.options.length >= 2 && it.answer >= 0 && it.answer < it.options.length)
    .map((it) => ({ id: shortId(), dim: it.dim, type: 'mcq', q: clampStr(it.q, 1000), options: it.options.slice(0, 6).map((o) => clampStr(o, 300)), answer: it.answer, explanation: clampStr(it.explanation, 600) }));
  if (!items.length) throw fail('AI etibarlı sual hazırlaya bilmədi, yenidən cəhd edin', 502);
  const tid = id('tst');
  run("INSERT INTO assessment_tests (id, company_id, title, description, dimensions, items, time_limit_min, status, source, created_by) VALUES (?,?,?,?,?,?,?,'draft','ai',?)",
    tid, companyId, clampStr(data.title || `${v?.title || role} — bacarıq testi`, 200), 'AI ilə hazırlanmış qaralama. HR yoxlayıb təsdiqləməlidir.',
    JSON.stringify([...new Set(items.map((i) => i.dim))]), JSON.stringify(items), Math.max(5, Math.min(120, Number(timeLimitMin) || 20)), userId);
  return getTest(companyId, tid);
}

// HR sualları redaktə edir; kitabxana testləri dəyişdirilmir
export function updateTest(companyId, testId, { title, items, time_limit_min }) {
  const t = must(one('SELECT * FROM assessment_tests WHERE id = ? AND company_id = ?', testId, companyId), 'Test tapılmadı');
  if (t.source === 'library') throw fail('Hazır kitabxana testləri redaktə olunmur');
  if (one('SELECT 1 FROM assessment_invites WHERE test_id = ?', testId)) throw fail('Bu testə artıq dəvət göndərilib — dəyişiklik üçün yeni test yaradın', 409);
  const clean = (Array.isArray(items) ? items : []).map((it) => {
    const options = (it.options || []).map((o) => clampStr(o, 300)).filter(Boolean).slice(0, 6);
    const answer = Number(it.answer);
    return { id: it.id || shortId(), dim: DIMENSIONS[it.dim] ? it.dim : 'analytical', type: 'mcq', q: clampStr(it.q, 1000), options, answer, explanation: clampStr(it.explanation, 600) };
  }).filter((it) => it.q && it.options.length >= 2 && Number.isInteger(it.answer) && it.answer >= 0 && it.answer < it.options.length);
  if (!clean.length) throw fail('Ən azı bir düzgün qurulmuş sual olmalıdır (2+ variant və düzgün cavab)');
  run("UPDATE assessment_tests SET title = ?, items = ?, dimensions = ?, time_limit_min = ?, status = 'draft', approved_by = NULL, approved_at = NULL WHERE id = ?",
    clampStr(title || t.title, 200), JSON.stringify(clean), JSON.stringify([...new Set(clean.map((i) => i.dim))]), Math.max(5, Math.min(120, Number(time_limit_min) || t.time_limit_min)), testId);
  return getTest(companyId, testId);
}

export function approveTest(companyId, userId, testId) {
  const t = must(one('SELECT * FROM assessment_tests WHERE id = ? AND company_id = ?', testId, companyId), 'Test tapılmadı');
  if (t.status === 'approved') return getTest(companyId, testId);
  run("UPDATE assessment_tests SET status = 'approved', approved_by = ?, approved_at = datetime('now') WHERE id = ?", userId, testId);
  return getTest(companyId, testId);
}

export function archiveTest(companyId, testId) {
  const t = must(one('SELECT * FROM assessment_tests WHERE id = ? AND company_id = ?', testId, companyId), 'Test tapılmadı');
  if (t.source === 'library') throw fail('Hazır kitabxana testi arxivləşdirilmir');
  run("UPDATE assessment_tests SET status = 'archived' WHERE id = ?", testId);
  return { ok: true };
}

// ---------- Dəvət ----------
export function createInvite({ companyId, userId, testId, candidateId, vacancyId = null, expiresDays = 7 }) {
  const t = must(one('SELECT * FROM assessment_tests WHERE id = ? AND company_id = ?', testId, companyId), 'Test tapılmadı');
  if (t.status !== 'approved') throw fail('Yalnız təsdiqlənmiş test göndərilə bilər', 409);
  must(one('SELECT id FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId), 'Namizəd tapılmadı');
  if (vacancyId) must(one('SELECT id FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId), 'Vakansiya tapılmadı');
  const token = newToken();
  const iid = id('ainv');
  const charged = chargeService(companyId, 'assessment', iid, userId);
  run('INSERT INTO assessment_invites (id, company_id, test_id, candidate_id, vacancy_id, token_hash, expires_at, credits_charged, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
    iid, companyId, testId, candidateId, vacancyId, sha256(token), inDays(expiresDays), charged, userId);
  return { invite: getInvite(companyId, iid), link: publicLink('t', token) };
}

export function cancelInvite(companyId, userId, inviteId) {
  const inv = must(one('SELECT * FROM assessment_invites WHERE id = ? AND company_id = ?', inviteId, companyId), 'Dəvət tapılmadı');
  if (inv.status === 'completed') throw fail('Tamamlanmış test ləğv edilmir', 409);
  run("UPDATE assessment_invites SET status = 'cancelled' WHERE id = ?", inviteId);
  let refunded = 0;
  if (!inv.started_at && inv.credits_charged > 0 && inv.status !== 'cancelled') {
    refunded = inv.credits_charged;
    adjustCredits(companyId, refunded, 'refund:assessment', inviteId, userId);
  }
  return { ...getInvite(companyId, inviteId), refunded };
}

export function getInvite(companyId, inviteId) {
  const inv = one(`SELECT i.*, t.title AS test_title, t.dimensions, c.full_name AS candidate_name, c.email AS candidate_email, v.title AS vacancy_title
    FROM assessment_invites i JOIN assessment_tests t ON t.id = i.test_id JOIN candidates c ON c.id = i.candidate_id LEFT JOIN vacancies v ON v.id = i.vacancy_id
    WHERE i.id = ? AND i.company_id = ?`, inviteId, companyId);
  if (!inv) return null;
  const { token_hash, answers, ...rest } = inv;
  return { ...rest, dimensions: json(inv.dimensions, []), result: json(inv.result, null), note: VALIDATION_NOTE };
}

export function listInvites(companyId, { testId, candidateId } = {}) {
  return all(`SELECT i.id, i.status, i.test_id, i.candidate_id, i.vacancy_id, i.created_at, i.completed_at, i.expires_at, i.result,
      t.title AS test_title, c.full_name AS candidate_name, v.title AS vacancy_title
    FROM assessment_invites i JOIN assessment_tests t ON t.id = i.test_id JOIN candidates c ON c.id = i.candidate_id LEFT JOIN vacancies v ON v.id = i.vacancy_id
    WHERE i.company_id = ? ${testId ? 'AND i.test_id = ?' : ''} ${candidateId ? 'AND i.candidate_id = ?' : ''} ORDER BY i.created_at DESC LIMIT 500`,
  ...[companyId, testId, candidateId].filter(Boolean)).map((x) => ({ ...x, result: json(x.result, null) }));
}

// ---------- Namizəd tərəfi ----------
// Variantların sırası hər dəvət üçün sabit, lakin fərqli qarışdırılır (düzgün cavabın yeri təxmin edilməsin)
function perm(seed, n) {
  const h = crypto.createHash('sha256').update(seed).digest();
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = h[i % h.length] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a; // göstərilən mövqe -> orijinal indeks
}

function byToken(token) {
  const inv = one('SELECT * FROM assessment_invites WHERE token_hash = ?', sha256(String(token)));
  if (!inv) throw fail('Test linki etibarsızdır', 404);
  if (inv.status === 'cancelled') throw fail('Bu test ləğv edilib', 410);
  if (!['completed'].includes(inv.status) && !inv.started_at && inv.expires_at && new Date(inv.expires_at) < new Date()) {
    run("UPDATE assessment_invites SET status = 'expired' WHERE id = ?", inv.id);
    throw fail('Test linkinin müddəti bitib', 410);
  }
  // Vaxt bitibsə, saxlanılmış cavablarla avtomatik tamamlanır
  if (inv.status === 'in_progress' && inv.deadline_at && Date.now() > toDate(inv.deadline_at).getTime() + GRACE_SEC * 1000) finalize(inv, json(inv.answers, {}), true);
  return one('SELECT * FROM assessment_invites WHERE id = ?', inv.id);
}

export function publicTest(token) {
  const inv = byToken(token);
  const t = one('SELECT * FROM assessment_tests WHERE id = ?', inv.test_id);
  const company = one('SELECT name FROM companies WHERE id = ?', inv.company_id);
  const c = one('SELECT full_name FROM candidates WHERE id = ?', inv.candidate_id);
  const items = json(t.items, []);
  const base = {
    kind: 'assessment', company: company?.name, title: t.title, description: t.description, time_limit_min: t.time_limit_min,
    item_count: items.length, candidate_first_name: (c?.full_name || '').split(' ')[0] || null, status: inv.status,
    consent_given: !!inv.consent_at, expires_at: inv.expires_at, likert_labels: LIKERT_LABELS,
  };
  if (inv.status !== 'in_progress') return base;
  const answers = json(inv.answers, {});
  return {
    ...base, deadline_at: toDate(inv.deadline_at).toISOString(), server_now: new Date().toISOString(),
    items: items.map((it) => {
      if (it.type === 'likert') return { id: it.id, type: 'likert', q: it.q, answer: answers[it.id] ?? null };
      const p = perm(inv.id + it.id, it.options.length);
      const shown = answers[it.id] == null ? null : p.indexOf(answers[it.id]);
      return { id: it.id, type: 'mcq', q: it.q, options: p.map((k) => it.options[k]), answer: shown };
    }),
  };
}

export function startTest(token) {
  const inv = byToken(token);
  if (inv.status === 'completed') throw fail('Test artıq tamamlanıb', 409);
  if (!inv.started_at) {
    const t = one('SELECT time_limit_min FROM assessment_tests WHERE id = ?', inv.test_id);
    run("UPDATE assessment_invites SET consent_at = datetime('now'), started_at = datetime('now'), deadline_at = datetime('now', ?), status = 'in_progress' WHERE id = ?", `+${t.time_limit_min} minutes`, inv.id);
  }
  return publicTest(token);
}

// Cavab namizədin gördüyü mövqedə gəlir; orijinal indeksə çevrilib saxlanılır
function normalize(inv, raw) {
  const items = json(one('SELECT items FROM assessment_tests WHERE id = ?', inv.test_id).items, []);
  const out = { ...json(inv.answers, {}) };
  for (const it of items) {
    if (!(it.id in (raw || {}))) continue;
    const v = raw[it.id];
    if (v === null || v === '') { delete out[it.id]; continue; }
    const n = Number(v);
    if (it.type === 'likert') { if (Number.isInteger(n) && n >= 1 && n <= 5) out[it.id] = n; }
    else if (Number.isInteger(n) && n >= 0 && n < it.options.length) out[it.id] = perm(inv.id + it.id, it.options.length)[n];
  }
  return out;
}

export function saveTestAnswers(token, raw) {
  const inv = byToken(token);
  if (inv.status !== 'in_progress') throw fail(inv.status === 'completed' ? 'Test vaxtı bitib və ya tamamlanıb' : 'Test başlanmayıb', 409);
  run('UPDATE assessment_invites SET answers = ? WHERE id = ?', JSON.stringify(normalize(inv, raw)), inv.id);
  return { saved: true };
}

export function submitTest(token, raw) {
  const inv = byToken(token);
  if (inv.status === 'completed') return { submitted: true, already: true };
  if (inv.status !== 'in_progress') throw fail('Test başlanmayıb', 409);
  finalize(inv, normalize(inv, raw), false);
  return { submitted: true };
}

export function scoreItems(items, answers) {
  const per = {};
  for (const it of items) {
    per[it.dim] ??= { correct: 0, total: 0, likert: [], answered: 0 };
    const d = per[it.dim];
    const a = answers[it.id];
    if (it.type === 'likert') {
      if (a != null) { d.likert.push(it.reverse ? 6 - a : a); d.answered++; }
      d.total++;
    } else {
      d.total++;
      if (a != null) d.answered++;
      if (a === it.answer) d.correct++;
    }
  }
  const dims = Object.entries(per).map(([key, d]) => {
    const isLikert = d.likert.length > 0 || items.some((i) => i.dim === key && i.type === 'likert');
    const score = isLikert ? (d.likert.length ? Math.round(((d.likert.reduce((x, y) => x + y, 0) / d.likert.length) - 1) / 4 * 100) : null) : Math.round((d.correct / d.total) * 100);
    return { key, label: DIMENSIONS[key] || key, kind: isLikert ? 'self_report' : 'ability', score, correct: isLikert ? null : d.correct, total: d.total, answered: d.answered };
  });
  const ability = dims.filter((d) => d.kind === 'ability');
  const overall = ability.length
    ? Math.round(ability.reduce((s, d) => s + d.correct, 0) / ability.reduce((s, d) => s + d.total, 0) * 100)
    : avg(dims.map((d) => d.score).filter((x) => x != null));
  return { overall, dimensions: dims, answered: Object.keys(answers).length, total: items.length };
}

function finalize(inv, answers, timedOut) {
  const items = json(one('SELECT items FROM assessment_tests WHERE id = ?', inv.test_id).items, []);
  const result = { ...scoreItems(items, answers), timed_out: timedOut, duration_min: inv.started_at ? Math.round((Date.now() - toDate(inv.started_at).getTime()) / 60000) : null };
  tx(() => {
    run("UPDATE assessment_invites SET answers = ?, result = ?, status = 'completed', completed_at = datetime('now') WHERE id = ? AND status != 'completed'", JSON.stringify(answers), JSON.stringify(result), inv.id);
    run('INSERT OR IGNORE INTO notifications (company_id, kind, title, body, link, dedupe_key) VALUES (?,?,?,?,?,?)', inv.company_id, 'assessment_completed',
      'Namizəd testi tamamladı', `Ümumi nəticə: ${result.overall ?? '—'}`, `#/assessments/invite/${inv.id}`, `assess:${inv.id}`);
  });
}

// ---------- Müqayisə ----------
export function compare(companyId, testId, vacancyId = null) {
  const t = getTest(companyId, testId);
  const rows = all(`SELECT i.id, i.candidate_id, i.result, i.completed_at, c.full_name FROM assessment_invites i JOIN candidates c ON c.id = i.candidate_id
    WHERE i.company_id = ? AND i.test_id = ? AND i.status = 'completed' ${vacancyId ? 'AND i.vacancy_id = ?' : ''} ORDER BY i.completed_at DESC`, ...[companyId, testId, vacancyId].filter(Boolean))
    .map((r) => ({ ...r, result: json(r.result, {}) }));
  const overalls = rows.map((r) => r.result.overall).filter((x) => x != null).sort((a, b) => a - b);
  // Faizlik dərəcə: eyni testi keçən bu şirkətin namizədləri arasında
  const pr = (v) => (v == null || overalls.length < 3 ? null : Math.round(overalls.filter((x) => x < v).length / overalls.length * 100));
  return {
    test: { id: t.id, title: t.title, dimensions: t.dimensions },
    candidates: rows.map((r) => ({ invite_id: r.id, candidate_id: r.candidate_id, full_name: r.full_name, completed_at: r.completed_at, overall: r.result.overall, percentile: pr(r.result.overall), dimensions: r.result.dimensions, timed_out: r.result.timed_out })),
    note: overalls.length < 3 ? 'Faizlik dərəcə üçün ən az 3 nəticə lazımdır.' : null,
    validation_note: VALIDATION_NOTE,
  };
}

export function candidateResults(companyId, candidateId) {
  return all(`SELECT i.id, i.result, i.completed_at, t.title FROM assessment_invites i JOIN assessment_tests t ON t.id = i.test_id
    WHERE i.company_id = ? AND i.candidate_id = ? AND i.status = 'completed'`, companyId, candidateId).map((r) => ({ ...r, result: json(r.result, {}) }));
}

export const creditCostNote = () => config.credits.cost.assessment;
