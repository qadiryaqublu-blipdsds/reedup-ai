// 8.3 AI Performance Support: məqsəd və KPI izlənməsi, KPI nəticələrinin təhlili, kompetensiya boşluqları,
// inkişaf planı və rəhbər üçün hesabat. AI performans qərarı VERMİR — yalnız sübutlara əsaslanan analitik dəstək.
import { aiCall } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json } from '../db.js';
import { fail, must, clampStr, numOrNull } from './common.js';
import { employeeEvidence } from './training.js';

// KPI icra faizi: "up" — faktiki/hədəf, "down" (məs. xərc, gecikmə) — hədəf/faktiki
export function attainment(g) {
  if (g.target == null || g.actual == null) return null;
  if (g.direction === 'down') return g.actual <= 0 ? 100 : Math.round(Math.min(200, (g.target / g.actual) * 100));
  return g.target === 0 ? null : Math.round(Math.min(200, (g.actual / g.target) * 100));
}

export function listGoals(companyId, employeeId) {
  return all('SELECT * FROM goals WHERE company_id = ? AND employee_id = ? ORDER BY status, created_at', companyId, employeeId).map((g) => ({ ...g, attainment: attainment(g) }));
}

export function saveGoal(companyId, userId, employeeId, body, goalId = null) {
  must(one('SELECT id FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  const title = clampStr(body.title, 200);
  if (!title) throw fail('Məqsəd adı tələb olunur');
  const vals = [title, clampStr(body.kpi, 200) || null, numOrNull(body.target), numOrNull(body.actual), clampStr(body.unit, 30) || null, clampStr(body.period, 40) || null,
    Math.max(0.1, Math.min(10, Number(body.weight) || 1)), body.direction === 'down' ? 'down' : 'up', ['active', 'done', 'dropped'].includes(body.status) ? body.status : 'active', clampStr(body.note, 1000) || null];
  if (goalId) {
    must(one('SELECT id FROM goals WHERE id = ? AND company_id = ? AND employee_id = ?', goalId, companyId, employeeId), 'Məqsəd tapılmadı');
    run("UPDATE goals SET title = ?, kpi = ?, target = ?, actual = ?, unit = ?, period = ?, weight = ?, direction = ?, status = ?, note = ?, updated_at = datetime('now') WHERE id = ?", ...vals, goalId);
  } else {
    run('INSERT INTO goals (id, company_id, employee_id, title, kpi, target, actual, unit, period, weight, direction, status, note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id('goal'), companyId, employeeId, ...vals, userId);
  }
  return listGoals(companyId, employeeId);
}

export function deleteGoal(companyId, employeeId, goalId) {
  run('DELETE FROM goals WHERE id = ? AND company_id = ? AND employee_id = ?', goalId, companyId, employeeId);
  return listGoals(companyId, employeeId);
}

// Çəkili KPI xülasəsi (deterministik)
export function kpiSummary(companyId, employeeId) {
  const goals = listGoals(companyId, employeeId).filter((g) => g.status !== 'dropped');
  const measured = goals.filter((g) => g.attainment != null);
  const wsum = measured.reduce((s, g) => s + g.weight, 0);
  return {
    goals: goals.length, measured: measured.length,
    weighted_attainment: wsum ? Math.round(measured.reduce((s, g) => s + Math.min(g.attainment, 150) * g.weight, 0) / wsum) : null,
    below_80: measured.filter((g) => g.attainment < 80).map((g) => ({ title: g.title, attainment: g.attainment })),
    above_110: measured.filter((g) => g.attainment > 110).map((g) => ({ title: g.title, attainment: g.attainment })),
    missing_data: goals.filter((g) => g.attainment == null).map((g) => g.title),
  };
}

const ANALYSIS_SCHEMA = S.obj({
  summary: S.str('Rəhbər üçün 3-5 cümləlik faktlara əsaslanan xülasə'),
  kpi_insights: S.arr(S.str('Konkret KPI-a istinad edən müşahidə')),
  competency_gaps: S.arr(S.str('Sübuta əsaslanan kompetensiya boşluğu')),
  development_plan: S.arr(S.obj({ action: S.str(), owner: S.enum(['employee', 'manager', 'hr']), timeframe: S.str() })),
  questions_for_manager: S.arr(S.str('Rəhbərin işçi ilə görüşdə müzakirə edə biləcəyi suallar')),
  data_gaps: S.arr(S.str('Təhlil üçün çatışmayan məlumat')),
});

export async function analyze({ companyId, userId, employeeId, period, managerNote }) {
  const { employee, text } = employeeEvidence(companyId, employeeId);
  const kpi = kpiSummary(companyId, employeeId);
  const goals = listGoals(companyId, employeeId).filter((g) => g.status !== 'dropped');
  if (!goals.length && !clampStr(managerNote)) throw fail('Təhlil üçün ən azı bir məqsəd/KPI və ya rəhbər qeydi lazımdır', 409);
  const { data, meta } = await aiCall({
    companyId, userId, service: 'performance_analysis', tier: 'smart', ref: employeeId, maxTokens: 5000,
    system: 'Sən performans idarəetməsi üzrə analitiksən. YALNIZ verilmiş KPI rəqəmlərinə, test nəticələrinə və rəhbər qeydlərinə əsaslan; rəqəm uydurma. Mükafat, cəza, işdən çıxarma, vəzifə dəyişikliyi və ya reytinq QƏRARI vermə — yalnız analitik dəstək və inkişaf tövsiyəsi. Kənar amilləri (resurs, prioritet dəyişikliyi) ehtimal kimi qeyd et. Azərbaycan dilində.',
    prompt: `${text}\n\nDövr: ${clampStr(period, 40) || 'göstərilməyib'}\nKPI xülasəsi: ${JSON.stringify(kpi)}\nMəqsədlər:\n${goals.map((g) => `- ${g.title}${g.kpi ? ` [${g.kpi}]` : ''}: hədəf ${g.target ?? '?'} ${g.unit || ''}, faktiki ${g.actual ?? '?'}, icra ${g.attainment ?? '?'}%, çəki ${g.weight}${g.note ? `; qeyd: ${g.note}` : ''}`).join('\n')}\nRəhbərin qeydi: ${clampStr(managerNote, 3000) || 'yoxdur'}`,
    schema: ANALYSIS_SCHEMA,
  });
  const rid = id('perf');
  run('INSERT INTO performance_reviews (id, company_id, employee_id, period, kpi_summary, analysis, manager_note, provider, model, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
    rid, companyId, employee.id, clampStr(period, 40) || null, JSON.stringify(kpi), JSON.stringify(data), clampStr(managerNote, 3000) || null, meta.provider, meta.model, userId);
  return getReview(companyId, rid);
}

export function getReview(companyId, reviewId) {
  const r = must(one('SELECT r.*, e.full_name, e.position FROM performance_reviews r JOIN employees e ON e.id = r.employee_id WHERE r.id = ? AND r.company_id = ?', reviewId, companyId), 'Hesabat tapılmadı');
  return { ...r, kpi_summary: json(r.kpi_summary, {}), analysis: json(r.analysis, {}), disclaimer: 'Bu hesabat analitik dəstəkdir; performans qərarını rəhbər və HR verir.' };
}

export function listReviews(companyId, employeeId) {
  return all('SELECT id, period, created_at, kpi_summary FROM performance_reviews WHERE company_id = ? AND employee_id = ? ORDER BY created_at DESC', companyId, employeeId).map((r) => ({ ...r, kpi_summary: json(r.kpi_summary, {}) }));
}

// Rəhbər üçün komanda hesabatı (deterministik)
export function teamReport(companyId, { department, manager } = {}) {
  const emps = all(`SELECT id, full_name, position, department, manager_name FROM employees WHERE company_id = ? AND status = 'active' ${department ? 'AND department = ?' : ''} ${manager ? 'AND manager_name = ?' : ''} ORDER BY full_name`, ...[companyId, department, manager].filter(Boolean));
  return emps.map((e) => ({ ...e, kpi: kpiSummary(companyId, e.id), last_review: one('SELECT created_at FROM performance_reviews WHERE employee_id = ? ORDER BY created_at DESC LIMIT 1', e.id)?.created_at ?? null }));
}
