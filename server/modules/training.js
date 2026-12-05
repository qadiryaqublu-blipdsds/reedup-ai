// 8.2 AI Training: fərdi təlim planları, təlim materialları, bilik testləri (link ilə), nəticələrin qiymətləndirilməsi,
// bacarıq boşluqları, təkrar təlim tövsiyələri və təlim tarixçəsi.
import crypto from 'node:crypto';
import { aiCall } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json, tx, notify } from '../db.js';
import { sha256 } from '../auth.js';
import { newToken, inDays, publicLink, fail, must, shortId, clampStr, toDate } from './common.js';
import { latestMap } from './competency.js';

// ---------- Materiallar ----------
const MAT_SCHEMA = S.obj({
  title: S.str(),
  sections: S.arr(S.obj({ heading: S.str(), body: S.str('Aydın izah, nümunə ilə; 80-200 söz') })),
  key_points: S.arr(S.str()),
  practice: S.arr(S.str('Praktik tapşırıq')),
});

export async function generateMaterial({ companyId, userId, topic, level = 'başlanğıc', audience, notes }) {
  if (!clampStr(topic, 200)) throw fail('Mövzu tələb olunur');
  const { data } = await aiCall({
    companyId, userId, service: 'training_material', tier: 'smart', ref: null, maxTokens: 7000,
    system: 'Sən korporativ təlim materialları hazırlayan metodistsən. Strukturlu, praktik, dəqiq material yaz. Əmin olmadığın normativ akt nömrələri, statistika və ya istinadları UYDURMA. Azərbaycan dilində.',
    prompt: `Mövzu: ${topic}\nSəviyyə: ${level}\nAuditoriya: ${clampStr(audience, 200) || 'şirkət əməkdaşları'}\nQeydlər: ${clampStr(notes, 2000) || '—'}`,
    schema: MAT_SCHEMA,
  });
  const content = [...data.sections.map((s) => `## ${s.heading}\n${s.body}`), `## Əsas məqamlar\n${data.key_points.map((k) => `- ${k}`).join('\n')}`, `## Praktik tapşırıqlar\n${data.practice.map((k, i) => `${i + 1}. ${k}`).join('\n')}`].join('\n\n');
  const mid = id('mat');
  run('INSERT INTO training_materials (id, company_id, title, topic, level, content, source, created_by) VALUES (?,?,?,?,?,?,?,?)', mid, companyId, clampStr(data.title || topic, 200), clampStr(topic, 200), clampStr(level, 60), content, 'ai', userId);
  return getMaterial(companyId, mid);
}

export function saveMaterial(companyId, userId, { title, topic, level, content }, matId = null) {
  if (!clampStr(title, 200) || !clampStr(content, 60000)) throw fail('Başlıq və məzmun tələb olunur');
  if (matId) {
    must(one('SELECT id FROM training_materials WHERE id = ? AND company_id = ?', matId, companyId), 'Material tapılmadı');
    run('UPDATE training_materials SET title = ?, topic = ?, level = ?, content = ? WHERE id = ?', clampStr(title, 200), clampStr(topic, 200), clampStr(level, 60), clampStr(content, 60000), matId);
    return getMaterial(companyId, matId);
  }
  const mid = id('mat');
  run('INSERT INTO training_materials (id, company_id, title, topic, level, content, source, created_by) VALUES (?,?,?,?,?,?,?,?)', mid, companyId, clampStr(title, 200), clampStr(topic, 200), clampStr(level, 60), clampStr(content, 60000), 'manual', userId);
  return getMaterial(companyId, mid);
}
export const getMaterial = (companyId, matId) => must(one('SELECT * FROM training_materials WHERE id = ? AND company_id = ?', matId, companyId), 'Material tapılmadı');
export const listMaterials = (companyId) => all('SELECT id, title, topic, level, source, created_at, (SELECT COUNT(*) FROM knowledge_tests k WHERE k.material_id = m.id) AS tests FROM training_materials m WHERE company_id = ? ORDER BY created_at DESC', companyId);
export function deleteMaterial(companyId, matId) { run('DELETE FROM training_materials WHERE id = ? AND company_id = ?', matId, companyId); return { ok: true }; }

// ---------- Bilik testləri ----------
const KT_SCHEMA = S.obj({ items: S.arr(S.obj({ q: S.str(), options: S.arr(S.str()), answer: S.int('düzgün variantın indeksi'), explanation: S.str() })) });

export async function generateKnowledgeTest({ companyId, userId, materialId, count = 10 }) {
  const m = getMaterial(companyId, materialId);
  const n = Math.max(3, Math.min(25, Number(count) || 10));
  const { data } = await aiCall({
    companyId, userId, service: 'knowledge_test', tier: 'fast', ref: materialId, maxTokens: 5000,
    system: 'Verilmiş təlim materialı əsasında bilik testi hazırla. Hər sualın 4 variantı və YALNIZ bir düzgün cavabı olsun; suallar YALNIZ materialdakı məzmuna əsaslansın. Azərbaycan dilində.',
    prompt: `Sual sayı: ${n}\n\nMATERİAL: ${m.title}\n${m.content.slice(0, 40000)}`,
    schema: KT_SCHEMA,
  });
  const items = data.items.slice(0, n).filter((it) => it.options?.length >= 2 && it.answer >= 0 && it.answer < it.options.length)
    .map((it) => ({ id: shortId(), q: clampStr(it.q, 800), options: it.options.slice(0, 6).map((o) => clampStr(o, 300)), answer: it.answer, explanation: clampStr(it.explanation, 500) }));
  if (!items.length) throw fail('AI etibarlı sual hazırlaya bilmədi', 502);
  const tid = id('kt');
  run('INSERT INTO knowledge_tests (id, company_id, material_id, title, items, created_by) VALUES (?,?,?,?,?,?)', tid, companyId, materialId, `${m.title} — bilik testi`, JSON.stringify(items), userId);
  return getKnowledgeTest(companyId, tid);
}

export function getKnowledgeTest(companyId, testId) {
  const t = must(one('SELECT * FROM knowledge_tests WHERE id = ? AND company_id = ?', testId, companyId), 'Test tapılmadı');
  return { ...t, items: json(t.items, []) };
}
export const listKnowledgeTests = (companyId) => all("SELECT k.id, k.title, k.status, k.pass_score, k.time_limit_min, k.material_id, k.created_at, json_array_length(k.items) AS count, (SELECT COUNT(*) FROM test_attempts a WHERE a.test_id = k.id AND a.status = 'completed') AS completed FROM knowledge_tests k WHERE company_id = ? AND status != 'archived' ORDER BY created_at DESC", companyId);

export function updateKnowledgeTest(companyId, testId, { title, items, pass_score, time_limit_min, approve }) {
  const t = getKnowledgeTest(companyId, testId);
  const locked = one('SELECT 1 FROM test_attempts WHERE test_id = ?', testId);
  let clean = t.items;
  if (Array.isArray(items)) {
    if (locked) throw fail('Bu test artıq təyin olunub — sualları dəyişmək üçün yeni test yaradın', 409);
    clean = items.map((it) => ({ id: it.id || shortId(), q: clampStr(it.q, 800), options: (it.options || []).map((o) => clampStr(o, 300)).filter(Boolean).slice(0, 6), answer: Number(it.answer), explanation: clampStr(it.explanation, 500) }))
      .filter((it) => it.q && it.options.length >= 2 && Number.isInteger(it.answer) && it.answer >= 0 && it.answer < it.options.length);
    if (!clean.length) throw fail('Ən azı bir düzgün qurulmuş sual olmalıdır');
  }
  const status = approve ? 'approved' : (Array.isArray(items) ? 'draft' : t.status);
  run('UPDATE knowledge_tests SET title = ?, items = ?, pass_score = ?, time_limit_min = ?, status = ?, approved_by = CASE WHEN ? THEN approved_by ELSE NULL END WHERE id = ?',
    clampStr(title || t.title, 200), JSON.stringify(clean), Math.max(1, Math.min(100, Number(pass_score) || t.pass_score)), Math.max(3, Math.min(120, Number(time_limit_min) || t.time_limit_min)), status, status === 'approved' ? 1 : 0, testId);
  return getKnowledgeTest(companyId, testId);
}

export function assignTest({ companyId, userId, testId, employeeId, expiresDays = 7 }) {
  const t = getKnowledgeTest(companyId, testId);
  if (t.status !== 'approved') throw fail('Yalnız təsdiqlənmiş test təyin olunur', 409);
  must(one("SELECT id FROM employees WHERE id = ? AND company_id = ? AND status = 'active'", employeeId, companyId), 'Aktiv işçi tapılmadı');
  const token = newToken();
  const aid = id('att');
  run('INSERT INTO test_attempts (id, company_id, test_id, employee_id, token_hash, expires_at, created_by) VALUES (?,?,?,?,?,?,?)', aid, companyId, testId, employeeId, sha256(token), inDays(expiresDays), userId);
  return { attempt_id: aid, link: publicLink('k', token) };
}

function perm(seed, n) {
  const h = crypto.createHash('sha256').update(seed).digest();
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = h[i % h.length] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function attemptByToken(token) {
  const a = one('SELECT * FROM test_attempts WHERE token_hash = ?', sha256(String(token)));
  if (!a) throw fail('Test linki etibarsızdır', 404);
  if (a.status === 'cancelled') throw fail('Bu test ləğv edilib', 410);
  if (a.status === 'invited' && a.expires_at && new Date(a.expires_at) < new Date()) { run("UPDATE test_attempts SET status = 'expired' WHERE id = ?", a.id); throw fail('Linkin müddəti bitib', 410); }
  if (a.status === 'in_progress' && Date.now() > toDate(a.deadline_at).getTime() + 30000) finalizeAttempt(a, json(a.answers, {}), true);
  return one('SELECT * FROM test_attempts WHERE id = ?', a.id);
}

export function publicKnowledgeTest(token) {
  const a = attemptByToken(token);
  const t = one('SELECT * FROM knowledge_tests WHERE id = ?', a.test_id);
  const e = one('SELECT full_name FROM employees WHERE id = ?', a.employee_id);
  const company = one('SELECT name FROM companies WHERE id = ?', a.company_id)?.name;
  const items = json(t.items, []);
  const base = { kind: 'knowledge', company, title: t.title, time_limit_min: t.time_limit_min, pass_score: t.pass_score, item_count: items.length, first_name: (e?.full_name || '').split(' ')[0], status: a.status, consent_given: !!a.started_at };
  if (a.status === 'completed') return { ...base, score: a.score, passed: !!a.passed };
  if (a.status !== 'in_progress') return base;
  const ans = json(a.answers, {});
  return { ...base, deadline_at: toDate(a.deadline_at).toISOString(), server_now: new Date().toISOString(),
    items: items.map((it) => { const p = perm(a.id + it.id, it.options.length); return { id: it.id, type: 'mcq', q: it.q, options: p.map((k) => it.options[k]), answer: ans[it.id] == null ? null : p.indexOf(ans[it.id]) }; }) };
}

export function startKnowledgeTest(token) {
  const a = attemptByToken(token);
  if (a.status === 'invited') {
    const t = one('SELECT time_limit_min FROM knowledge_tests WHERE id = ?', a.test_id);
    run("UPDATE test_attempts SET status = 'in_progress', started_at = datetime('now'), deadline_at = datetime('now', ?) WHERE id = ?", `+${t.time_limit_min} minutes`, a.id);
  }
  return publicKnowledgeTest(token);
}

function normalizeAttempt(a, raw) {
  const items = json(one('SELECT items FROM knowledge_tests WHERE id = ?', a.test_id).items, []);
  const out = { ...json(a.answers, {}) };
  for (const it of items) {
    if (!(it.id in (raw || {}))) continue;
    const n = Number(raw[it.id]);
    if (raw[it.id] === null || raw[it.id] === '') delete out[it.id];
    else if (Number.isInteger(n) && n >= 0 && n < it.options.length) out[it.id] = perm(a.id + it.id, it.options.length)[n];
  }
  return out;
}

export function saveAttemptAnswers(token, raw) {
  const a = attemptByToken(token);
  if (a.status !== 'in_progress') throw fail('Test aktiv deyil', 409);
  run('UPDATE test_attempts SET answers = ? WHERE id = ?', JSON.stringify(normalizeAttempt(a, raw)), a.id);
  return { saved: true };
}

export function submitAttempt(token, raw) {
  const a = attemptByToken(token);
  if (a.status === 'completed') return { submitted: true, score: a.score, passed: !!a.passed };
  if (a.status !== 'in_progress') throw fail('Test başlanmayıb', 409);
  finalizeAttempt(a, normalizeAttempt(a, raw), false);
  const done = one('SELECT score, passed FROM test_attempts WHERE id = ?', a.id);
  return { submitted: true, score: done.score, passed: !!done.passed };
}

function finalizeAttempt(a, answers, timedOut) {
  const t = one('SELECT items, pass_score, title FROM knowledge_tests WHERE id = ?', a.test_id);
  const items = json(t.items, []);
  const wrong = items.filter((it) => answers[it.id] !== it.answer).map((it) => ({ id: it.id, q: it.q, correct: it.options[it.answer], explanation: it.explanation }));
  const score = items.length ? Math.round((items.length - wrong.length) / items.length * 100) : 0;
  const passed = score >= t.pass_score ? 1 : 0;
  tx(() => {
    run("UPDATE test_attempts SET answers = ?, score = ?, passed = ?, details = ?, status = 'completed', completed_at = datetime('now') WHERE id = ? AND status != 'completed'", JSON.stringify(answers), score, passed, JSON.stringify({ wrong, timed_out: timedOut }), a.id);
  });
  const e = one('SELECT full_name FROM employees WHERE id = ?', a.employee_id);
  notify(a.company_id, { kind: 'knowledge_test', title: `${e?.full_name || 'İşçi'} bilik testini tamamladı: ${score}%`, body: `${t.title} — ${passed ? 'keçdi' : 'keçmədi'}`, link: `#/training`, dedupeKey: `kt:${a.id}` });
}

export function listAttempts(companyId, { employeeId, testId } = {}) {
  return all(`SELECT a.id, a.status, a.score, a.passed, a.details, a.created_at, a.completed_at, a.employee_id, a.test_id, e.full_name, k.title, k.pass_score
    FROM test_attempts a JOIN employees e ON e.id = a.employee_id JOIN knowledge_tests k ON k.id = a.test_id WHERE a.company_id = ?
    ${employeeId ? 'AND a.employee_id = ?' : ''} ${testId ? 'AND a.test_id = ?' : ''} ORDER BY a.created_at DESC LIMIT 300`, ...[companyId, employeeId, testId].filter(Boolean))
    .map((x) => ({ ...x, details: json(x.details, null) }));
}

// ---------- Fərdi təlim planı ----------
const PLAN_SCHEMA = S.obj({
  title: S.str(),
  gaps: S.arr(S.obj({ skill: S.str(), evidence: S.str('Boşluğun hansı məlumata əsaslandığı'), priority: S.enum(['high', 'medium', 'low']) })),
  items: S.arr(S.obj({ skill: S.str(), objective: S.str('Ölçülə bilən məqsəd'), activity: S.str('Təlim fəaliyyəti (kurs, mentorluq, praktika)'), weeks: S.int('Neçə həftəyə') })),
});

export function employeeEvidence(companyId, employeeId) {
  const e = must(one('SELECT * FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  const parts = [`Vəzifə: ${e.position} (${e.department || '—'})`];
  const map = e.candidate_id ? latestMap(companyId, e.candidate_id) : null;
  if (map) parts.push(`Kompetensiya xəritəsi (işə qəbul zamanı): ${map.competencies.map((c) => `${c.label}: ${c.score ?? 'sübut yoxdur'}`).join(', ')}. İnkişaf sahələri: ${map.development_areas.join('; ')}`);
  const attempts = listAttempts(companyId, { employeeId }).filter((a) => a.status === 'completed');
  if (attempts.length) parts.push(`Bilik testləri: ${attempts.map((a) => `${a.title}: ${a.score}% (${a.passed ? 'keçdi' : 'keçmədi'})${a.details?.wrong?.length ? `; səhv mövzular: ${a.details.wrong.slice(0, 5).map((w) => w.q.slice(0, 80)).join(' | ')}` : ''}`).join('\n')}`);
  const rev = one('SELECT analysis FROM performance_reviews WHERE employee_id = ? ORDER BY created_at DESC LIMIT 1', employeeId);
  if (rev) { const r = json(rev.analysis, {}); parts.push(`Son performans təhlili: ${(r.competency_gaps || []).join('; ')}`); }
  const goals = all("SELECT title, target, actual, unit, direction FROM goals WHERE employee_id = ? AND status != 'dropped'", employeeId);
  if (goals.length) parts.push(`KPI: ${goals.map((g) => `${g.title}: ${g.actual ?? '?'} / ${g.target ?? '?'} ${g.unit || ''}`).join('; ')}`);
  return { employee: e, text: parts.join('\n\n') };
}

export async function generatePlan({ companyId, userId, employeeId, focus }) {
  const { employee, text } = employeeEvidence(companyId, employeeId);
  const mats = listMaterials(companyId);
  const { data } = await aiCall({
    companyId, userId, service: 'training_plan', tier: 'smart', ref: employeeId, maxTokens: 5000,
    system: 'Sən L&D mütəxəssisisən. İşçinin vəzifəsi və mövcud sübutlar (kompetensiya xəritəsi, test nəticələri, KPI) əsasında bacarıq boşluqlarını müəyyən et və 4-8 bəndlik fərdi təlim planı hazırla. Sübut yoxdursa bunu "evidence" sahəsində açıq yaz; boşluq uydurma. Qiymətləndirmə və ya işdən çıxarma qərarı vermə. Azərbaycan dilində.',
    prompt: `${text}\n\nDiqqət mərkəzi: ${clampStr(focus, 1000) || '—'}\nMövcud təlim materialları: ${mats.map((m) => m.title).join('; ') || 'yoxdur'}`,
    schema: PLAN_SCHEMA,
  });
  const start = Date.now();
  let acc = 0;
  const items = data.items.map((it) => {
    acc += Math.max(1, Math.min(26, it.weeks || 2));
    const mat = mats.find((m) => m.title.toLowerCase().includes(String(it.skill).toLowerCase().split(' ')[0]));
    return { id: shortId(), skill: clampStr(it.skill, 120), objective: clampStr(it.objective, 400), activity: clampStr(it.activity, 400), material_id: mat?.id || null, due: new Date(start + acc * 7 * 86400000).toISOString().slice(0, 10), status: 'todo' };
  });
  const pid = id('tpl');
  run('INSERT INTO training_plans (id, company_id, employee_id, title, gaps, items, created_by) VALUES (?,?,?,?,?,?,?)', pid, companyId, employee.id, clampStr(data.title || `${employee.full_name} — təlim planı`, 200), JSON.stringify(data.gaps), JSON.stringify(items), userId);
  return getPlan(companyId, pid);
}

export function getPlan(companyId, planId) {
  const p = must(one('SELECT * FROM training_plans WHERE id = ? AND company_id = ?', planId, companyId), 'Plan tapılmadı');
  const items = json(p.items, []);
  return { ...p, gaps: json(p.gaps, []), items, progress: items.length ? Math.round(items.filter((i) => i.status === 'done').length / items.length * 100) : 0 };
}

export function listPlans(companyId, { employeeId } = {}) {
  return all(`SELECT p.id, p.title, p.status, p.employee_id, p.created_at, p.items, e.full_name FROM training_plans p JOIN employees e ON e.id = p.employee_id WHERE p.company_id = ? ${employeeId ? 'AND p.employee_id = ?' : ''} ORDER BY p.created_at DESC`, ...[companyId, employeeId].filter(Boolean))
    .map(({ items, ...p }) => { const it = json(items, []); return { ...p, items: it.length, progress: it.length ? Math.round(it.filter((i) => i.status === 'done').length / it.length * 100) : 0 }; });
}

export function updatePlanItem(companyId, planId, itemId, { status }) {
  const p = getPlan(companyId, planId);
  const items = p.items.map((i) => (i.id === itemId ? { ...i, status: ['todo', 'in_progress', 'done'].includes(status) ? status : i.status, done_at: status === 'done' ? new Date().toISOString() : null } : i));
  const allDone = items.length && items.every((i) => i.status === 'done');
  run("UPDATE training_plans SET items = ?, status = ?, updated_at = datetime('now') WHERE id = ?", JSON.stringify(items), allDone ? 'completed' : 'active', planId);
  return getPlan(companyId, planId);
}

// Təkrar təlim tövsiyələri (deterministik): keçilməmiş testlər, gecikən plan bəndləri
export function recommendations(companyId, employeeId = null) {
  const out = [];
  for (const a of listAttempts(companyId, { employeeId }).filter((x) => x.status === 'completed' && !x.passed)) {
    const later = one("SELECT 1 FROM test_attempts WHERE employee_id = ? AND test_id = ? AND status = 'completed' AND passed = 1 AND completed_at > ?", a.employee_id, a.test_id, a.completed_at);
    if (!later) out.push({ employee_id: a.employee_id, full_name: a.full_name, type: 'retake', text: `"${a.title}" testindən ${a.score}% (keçid ${a.pass_score}%) — materialı təkrar keçib testi yenidən vermək tövsiyə olunur`, topics: (a.details?.wrong || []).slice(0, 3).map((w) => w.q) });
  }
  const today = new Date().toISOString().slice(0, 10);
  for (const p of all(`SELECT p.id, p.items, e.full_name, e.id AS employee_id FROM training_plans p JOIN employees e ON e.id = p.employee_id WHERE p.company_id = ? AND p.status = 'active' ${employeeId ? 'AND p.employee_id = ?' : ''}`, ...[companyId, employeeId].filter(Boolean))) {
    for (const it of json(p.items, []).filter((i) => i.status !== 'done' && i.due < today)) out.push({ employee_id: p.employee_id, full_name: p.full_name, type: 'overdue', text: `"${it.skill}" üzrə təlim bəndi gecikir (son tarix ${it.due})` });
  }
  return out;
}

export function history(companyId, employeeId) {
  const items = [];
  for (const a of listAttempts(companyId, { employeeId }).filter((x) => x.status === 'completed')) items.push({ at: a.completed_at, kind: 'test', text: `${a.title}: ${a.score}% (${a.passed ? 'keçdi' : 'keçmədi'})` });
  for (const p of all('SELECT title, items, created_at FROM training_plans WHERE employee_id = ? AND company_id = ?', employeeId, companyId)) {
    items.push({ at: p.created_at, kind: 'plan', text: `Təlim planı yaradıldı: ${p.title}` });
    for (const it of json(p.items, []).filter((i) => i.done_at)) items.push({ at: it.done_at, kind: 'done', text: `Tamamlandı: ${it.skill} — ${it.objective}` });
  }
  return items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
