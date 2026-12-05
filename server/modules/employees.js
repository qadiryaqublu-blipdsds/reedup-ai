// 8.1 AI Onboarding: işçi qeydiyyatı (işə qəbul olunmuş müraciətdən və ya əl ilə), 30/60/90 günlük plan,
// sənədlər və prosedurlar, checklist, rəhbər/HR izləmə paneli, adaptasiyanın sübutlara əsaslanan qiymətləndirilməsi.
import { aiCall } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json, tx } from '../db.js';
import { fail, must, clampStr, shortId, toDate } from './common.js';

// ---------- İşçilər ----------
export function listEmployees(companyId, { status } = {}) {
  return all(`SELECT e.*,
      (SELECT status FROM onboarding_plans o WHERE o.employee_id = e.id) AS onboarding_status,
      (SELECT phases FROM onboarding_plans o WHERE o.employee_id = e.id) AS phases,
      (SELECT checklist FROM onboarding_plans o WHERE o.employee_id = e.id) AS checklist,
      (SELECT COUNT(*) FROM training_plans t WHERE t.employee_id = e.id AND t.status = 'active') AS active_training,
      (SELECT COUNT(*) FROM goals g WHERE g.employee_id = e.id AND g.status = 'active') AS active_goals
    FROM employees e WHERE e.company_id = ? ${status ? 'AND e.status = ?' : ''} ORDER BY e.status, e.start_date DESC, e.created_at DESC`, ...[companyId, status].filter(Boolean))
    .map(({ phases, checklist, ...e }) => ({ ...e, onboarding_progress: phases ? progress(json(phases, []), json(checklist, [])) : null }));
}

export function getEmployee(companyId, empId) {
  const e = must(one('SELECT * FROM employees WHERE id = ? AND company_id = ?', empId, companyId), 'İşçi tapılmadı');
  return { ...e, onboarding: getOnboarding(companyId, empId) };
}

export function saveEmployee(companyId, userId, body, empId = null) {
  const full = clampStr(body.full_name, 160); const position = clampStr(body.position, 160);
  if (!full || !position) throw fail('Ad və vəzifə tələb olunur');
  const vals = [full, clampStr(body.email, 200) || null, position, clampStr(body.department, 120) || null, clampStr(body.manager_name, 160) || null, clampStr(body.manager_email, 200) || null, body.start_date || null];
  if (empId) {
    must(one('SELECT id FROM employees WHERE id = ? AND company_id = ?', empId, companyId), 'İşçi tapılmadı');
    run('UPDATE employees SET full_name = ?, email = ?, position = ?, department = ?, manager_name = ?, manager_email = ?, start_date = ? WHERE id = ?', ...vals, empId);
    return getEmployee(companyId, empId);
  }
  const eid = id('emp');
  run('INSERT INTO employees (id, company_id, full_name, email, position, department, manager_name, manager_email, start_date, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)', eid, companyId, ...vals, userId);
  return getEmployee(companyId, eid);
}

// İşə qəbul olunmuş müraciətdən işçi yaradılır (namizəd məlumatları köçürülür)
export function fromApplication(companyId, userId, applicationId, { start_date, manager_name, manager_email } = {}) {
  const a = must(one(`SELECT a.*, c.full_name, c.email, v.title, v.department FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id
    WHERE a.id = ? AND a.company_id = ?`, applicationId, companyId), 'Müraciət tapılmadı');
  if (a.stage !== 'hired') throw fail('Yalnız "İşə qəbul" mərhələsindəki müraciətdən işçi yaradılır', 409);
  const existing = one('SELECT id FROM employees WHERE application_id = ? AND company_id = ?', applicationId, companyId);
  if (existing) return getEmployee(companyId, existing.id);
  const eid = id('emp');
  run('INSERT INTO employees (id, company_id, candidate_id, application_id, full_name, email, position, department, manager_name, manager_email, start_date, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    eid, companyId, a.candidate_id, applicationId, a.full_name || 'Adsız', a.email, a.title, a.department, clampStr(manager_name, 160) || null, clampStr(manager_email, 200) || null, start_date || (a.hired_at || '').slice(0, 10) || null, userId);
  return getEmployee(companyId, eid);
}

export function hiredWithoutEmployee(companyId) {
  return all(`SELECT a.id, a.hired_at, c.full_name, v.title FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id
    WHERE a.company_id = ? AND a.stage = 'hired' AND NOT EXISTS (SELECT 1 FROM employees e WHERE e.application_id = a.id) ORDER BY a.hired_at DESC`, companyId);
}

export function markLeft(companyId, empId, leftAt) {
  must(one('SELECT id FROM employees WHERE id = ? AND company_id = ?', empId, companyId), 'İşçi tapılmadı');
  run("UPDATE employees SET status = 'left', left_at = ? WHERE id = ?", leftAt || new Date().toISOString().slice(0, 10), empId);
  return getEmployee(companyId, empId);
}

export function deleteEmployee(companyId, empId) {
  must(one('SELECT id FROM employees WHERE id = ? AND company_id = ?', empId, companyId), 'İşçi tapılmadı');
  tx(() => {
    run('UPDATE exit_interviews SET employee_id = NULL WHERE employee_id = ?', empId);
    run('DELETE FROM employees WHERE id = ?', empId);
  });
  return { deleted: true };
}

// ---------- Onboarding ----------
function progress(phases, checklist) {
  const tasks = phases.flatMap((p) => p.tasks || []);
  const all2 = [...tasks, ...checklist];
  return all2.length ? Math.round(all2.filter((t) => t.done).length / all2.length * 100) : 0;
}

const PLAN_SCHEMA = S.obj({
  phases: S.arr(S.obj({
    day: S.enum(['30', '60', '90']),
    goal: S.str('Bu mərhələnin məqsədi'),
    tasks: S.arr(S.obj({ title: S.str(), owner: S.enum(['employee', 'manager', 'hr']), due_day: S.int('İşə başlamadan neçənci gün') })),
  })),
  documents: S.arr(S.obj({ title: S.str('Sənəd/prosedur adı'), purpose: S.str() })),
  checklist: S.arr(S.str('Birinci həftə üçün yoxlama siyahısı bəndi')),
  adaptation_program: S.str('Vəzifəyə uyğun adaptasiya proqramının qısa təsviri'),
});

export async function generateOnboarding({ companyId, userId, employeeId, notes }) {
  const e = must(one('SELECT * FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  const v = e.application_id ? one('SELECT v.* FROM applications a JOIN vacancies v ON v.id = a.vacancy_id WHERE a.id = ?', e.application_id) : null;
  const { data, meta } = await aiCall({
    companyId, userId, service: 'onboarding_plan', tier: 'smart', ref: employeeId, maxTokens: 6000,
    system: 'Sən HR onboarding mütəxəssisisən. Yeni işçi üçün real və icra oluna bilən 30/60/90 günlük plan hazırla: hər mərhələdə 4-7 konkret tapşırıq (kim məsuldur: employee/manager/hr), tanış olunmalı sənəd və prosedurlar, birinci həftə üçün checklist. Şirkətə xas olmayan qanuni tələbləri uydurma; ümumi standart prosedurları ("daxili intizam qaydaları", "əmək müqaviləsi" və s.) adlandır. Azərbaycan dilində.',
    prompt: `Vəzifə: ${e.position}\nDepartament: ${e.department || '—'}\n${v ? `Vakansiya öhdəlikləri: ${v.description || ''}\nTələblər: ${json(v.requirements, []).join('; ')}\nBacarıqlar: ${json(v.skills, []).join(', ')}` : ''}\nƏlavə qeydlər: ${clampStr(notes, 2000) || '—'}`,
    schema: PLAN_SCHEMA,
  });
  const phases = data.phases.map((p) => ({ day: Number(p.day), goal: p.goal, tasks: p.tasks.map((t) => ({ id: shortId(), title: clampStr(t.title, 300), owner: t.owner, due_day: Math.max(1, Math.min(120, t.due_day || Number(p.day))), done: false, done_at: null })) }))
    .sort((a, b) => a.day - b.day);
  const documents = data.documents.map((d) => ({ id: shortId(), title: clampStr(d.title, 200), purpose: clampStr(d.purpose, 400), acknowledged: false }));
  const checklist = data.checklist.map((t) => ({ id: shortId(), title: clampStr(t, 300), done: false }));
  tx(() => {
    run('DELETE FROM onboarding_plans WHERE employee_id = ?', employeeId);
    run('INSERT INTO onboarding_plans (id, company_id, employee_id, phases, documents, checklist, evaluation, provider, model, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id('onb'), companyId, employeeId, JSON.stringify(phases), JSON.stringify(documents), JSON.stringify(checklist), JSON.stringify({ adaptation_program: data.adaptation_program }), meta.provider, meta.model, userId);
  });
  return getOnboarding(companyId, employeeId);
}

export function getOnboarding(companyId, employeeId) {
  const o = one('SELECT * FROM onboarding_plans WHERE employee_id = ? AND company_id = ?', employeeId, companyId);
  if (!o) return null;
  const phases = json(o.phases, []); const checklist = json(o.checklist, []);
  const e = one('SELECT start_date FROM employees WHERE id = ?', employeeId);
  const day = e?.start_date ? Math.floor((Date.now() - toDate(e.start_date).getTime()) / 86400000) + 1 : null;
  const overdue = day == null ? [] : phases.flatMap((p) => p.tasks).filter((t) => !t.done && t.due_day < day).map((t) => t.id);
  return { ...o, phases, documents: json(o.documents, []), checklist, evaluation: json(o.evaluation, {}), progress: progress(phases, checklist), current_day: day, overdue };
}

// HR/rəhbər planı redaktə edir və tapşırıqları qeyd edir
export function updateOnboarding(companyId, employeeId, { phases, documents, checklist, status }) {
  const o = must(one('SELECT * FROM onboarding_plans WHERE employee_id = ? AND company_id = ?', employeeId, companyId), 'Onboarding planı yoxdur');
  const prev = json(o.phases, []).flatMap((p) => p.tasks);
  const cleanPhases = Array.isArray(phases) ? phases.map((p) => ({
    day: Number(p.day) || 30, goal: clampStr(p.goal, 400),
    tasks: (p.tasks || []).map((t) => {
      const was = prev.find((x) => x.id === t.id);
      const done = !!t.done;
      return { id: t.id || shortId(), title: clampStr(t.title, 300), owner: ['employee', 'manager', 'hr'].includes(t.owner) ? t.owner : 'employee', due_day: Math.max(1, Math.min(120, Number(t.due_day) || Number(p.day) || 30)), done, done_at: done ? (was?.done_at || new Date().toISOString()) : null };
    }).filter((t) => t.title),
  })) : json(o.phases, []);
  const cleanDocs = Array.isArray(documents) ? documents.map((d) => ({ id: d.id || shortId(), title: clampStr(d.title, 200), purpose: clampStr(d.purpose, 400), acknowledged: !!d.acknowledged })).filter((d) => d.title) : json(o.documents, []);
  const cleanCheck = Array.isArray(checklist) ? checklist.map((c) => ({ id: c.id || shortId(), title: clampStr(c.title, 300), done: !!c.done })).filter((c) => c.title) : json(o.checklist, []);
  run("UPDATE onboarding_plans SET phases = ?, documents = ?, checklist = ?, status = ?, updated_at = datetime('now') WHERE id = ?",
    JSON.stringify(cleanPhases), JSON.stringify(cleanDocs), JSON.stringify(cleanCheck), status === 'completed' ? 'completed' : 'active', o.id);
  return getOnboarding(companyId, employeeId);
}

const EVAL_SCHEMA = S.obj({
  summary: S.str('Adaptasiyanın gedişi haqqında sübutlara əsaslanan xülasə'),
  on_track: S.enum(['on_track', 'needs_attention', 'insufficient_data']),
  achievements: S.arr(S.str()),
  risks: S.arr(S.str()),
  recommendations: S.arr(S.str('Rəhbər və HR üçün konkret addım')),
});

// Adaptasiya nəticələrinin qiymətləndirilməsi: tapşırıqların icrası + rəhbərin qeydləri. Qərar deyil, analitik dəstək.
export async function evaluateOnboarding({ companyId, userId, employeeId, managerNotes }) {
  const o = getOnboarding(companyId, employeeId);
  if (!o) throw fail('Onboarding planı yoxdur', 404);
  const e = one('SELECT position, department FROM employees WHERE id = ?', employeeId);
  const { data } = await aiCall({
    companyId, userId, service: 'onboarding_eval', tier: 'fast', ref: employeeId, maxTokens: 2500,
    system: 'Sən HR analitikisən. Yeni işçinin adaptasiyasını YALNIZ verilmiş faktlara (tapşırıqların icrası, gecikmələr, rəhbərin qeydləri) əsasən qiymətləndir. İşdən çıxarma, sınaq müddəti və ya maaş barədə qərar vermə — yalnız analitik dəstək. Azərbaycan dilində.',
    prompt: `Vəzifə: ${e.position} (${e.department || '—'})\nİşdə ${o.current_day ?? '?'}-cü gün. İrəliləyiş: ${o.progress}%.\nMərhələlər:\n${o.phases.map((p) => `${p.day} gün — ${p.goal}\n${p.tasks.map((t) => `  [${t.done ? 'x' : ' '}] ${t.title} (${t.owner}, ${t.due_day}-cü gün${o.overdue.includes(t.id) ? ', GECİKİR' : ''})`).join('\n')}`).join('\n')}\nChecklist: ${o.checklist.filter((c) => c.done).length}/${o.checklist.length}\nSənədlərlə tanışlıq: ${o.documents.filter((d) => d.acknowledged).length}/${o.documents.length}\nRəhbərin qeydləri: ${clampStr(managerNotes, 3000) || 'yoxdur'}`,
    schema: EVAL_SCHEMA,
  });
  const evaluation = { ...o.evaluation, latest: { ...data, manager_notes: clampStr(managerNotes, 3000), at: new Date().toISOString() } };
  run("UPDATE onboarding_plans SET evaluation = ?, updated_at = datetime('now') WHERE id = ?", JSON.stringify(evaluation), o.id);
  return getOnboarding(companyId, employeeId);
}

// İzləmə paneli: bütün aktiv onboarding-lər
export function onboardingDashboard(companyId) {
  return all("SELECT e.id, e.full_name, e.position, e.department, e.manager_name, e.start_date FROM employees e JOIN onboarding_plans o ON o.employee_id = e.id WHERE e.company_id = ? AND e.status = 'active' ORDER BY e.start_date DESC", companyId)
    .map((e) => { const o = getOnboarding(companyId, e.id); return { ...e, progress: o.progress, current_day: o.current_day, overdue: o.overdue.length, status: o.status, on_track: o.evaluation?.latest?.on_track ?? null }; });
}
