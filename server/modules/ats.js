// ATS əsas obyektləri: vakansiyalar, müraciətlər, mərhələ dəyişiklikləri, tapşırıqlar.
// Mövcud Reedup ATS-i ilə inteqrasiya API (/api/v1) eyni funksiyalardan istifadə edir.
import { AIError } from '../ai/service.js';
import { one, all, run, id, json, tx } from '../db.js';
import { webhook } from './webhook.js';
import { deleteMediaForCandidate } from './media.js';

export const STAGES = ['applied', 'screened', 'shortlisted', 'interview', 'offer', 'hired', 'rejected', 'withdrawn'];

const arr = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 60) : typeof v === 'string' ? v.split(/[,\n;]/).map((x) => x.trim()).filter(Boolean).slice(0, 60) : []);
const numOrNull = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

export function upsertVacancy(companyId, userId, body, vacancyId = null) {
  const fields = {
    title: String(body.title || '').trim().slice(0, 200),
    department: body.department?.toString().slice(0, 120) || null,
    location: body.location?.toString().slice(0, 120) || null,
    employment_type: body.employment_type?.toString().slice(0, 60) || null,
    description: body.description?.toString().slice(0, 20000) || null,
    requirements: JSON.stringify(arr(body.requirements)),
    skills: JSON.stringify(arr(body.skills)),
    min_experience_years: numOrNull(body.min_experience_years),
    education: body.education?.toString().slice(0, 300) || null,
    languages: JSON.stringify(arr(body.languages)),
    salary_min: numOrNull(body.salary_min),
    salary_max: numOrNull(body.salary_max),
    status: ['draft', 'open', 'paused', 'closed'].includes(body.status) ? body.status : 'open',
  };
  if (!fields.title) throw new AIError('Vakansiya adı tələb olunur', { status: 400 });
  const existing = vacancyId
    ? one('SELECT id, status FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId)
    : body.external_id ? one('SELECT id, status FROM vacancies WHERE external_id = ? AND company_id = ?', String(body.external_id), companyId) : null;
  if (vacancyId && !existing) throw new AIError('Vakansiya tapılmadı', { status: 404 });
  if (existing) {
    const closedAt = fields.status === 'closed' && existing.status !== 'closed' ? new Date().toISOString() : null;
    run(
      `UPDATE vacancies SET title=?, department=?, location=?, employment_type=?, description=?, requirements=?, skills=?, min_experience_years=?, education=?, languages=?, salary_min=?, salary_max=?, status=?, closed_at = COALESCE(?, CASE WHEN ? = 'closed' THEN closed_at ELSE NULL END) WHERE id=?`,
      ...Object.values(fields), closedAt, fields.status, existing.id,
    );
    return getVacancy(companyId, existing.id);
  }
  const vid = id('vac');
  run(
    `INSERT INTO vacancies (id, company_id, external_id, owner_user_id, title, department, location, employment_type, description, requirements, skills, min_experience_years, education, languages, salary_min, salary_max, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    vid, companyId, body.external_id ? String(body.external_id) : null, userId, ...Object.values(fields),
  );
  return getVacancy(companyId, vid);
}

export function getVacancy(companyId, vacancyId) {
  const v = one('SELECT * FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId);
  if (!v) return null;
  return { ...v, requirements: json(v.requirements, []), skills: json(v.skills, []), languages: json(v.languages, []) };
}

export function listVacancies(companyId, { status } = {}) {
  return all(
    `SELECT v.id, v.title, v.department, v.location, v.status, v.created_at, v.closed_at, v.salary_min, v.salary_max, v.external_id,
            (SELECT COUNT(*) FROM applications a WHERE a.vacancy_id = v.id) AS applications,
            (SELECT COUNT(*) FROM cv_scores s WHERE s.vacancy_id = v.id) AS scored,
            (SELECT MAX(score) FROM cv_scores s WHERE s.vacancy_id = v.id) AS top_score
     FROM vacancies v WHERE v.company_id = ? ${status ? 'AND v.status = ?' : ''} ORDER BY v.created_at DESC`,
    ...[companyId, status].filter(Boolean),
  );
}

export function applyToVacancy(companyId, { candidateId, vacancyId, source = 'reedup', recruiterUserId = null, cost = null }) {
  const c = one('SELECT id FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId);
  const v = one('SELECT id FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId);
  if (!c || !v) throw new AIError('Namizəd və ya vakansiya tapılmadı', { status: 404 });
  const existing = one('SELECT * FROM applications WHERE candidate_id = ? AND vacancy_id = ?', candidateId, vacancyId);
  if (existing) return existing;
  const aid = id('app');
  tx(() => {
    run('INSERT INTO applications (id, company_id, vacancy_id, candidate_id, source, recruiter_user_id, cost) VALUES (?,?,?,?,?,?,?)', aid, companyId, vacancyId, candidateId, source, recruiterUserId, numOrNull(cost));
    run('INSERT INTO stage_events (company_id, application_id, from_stage, to_stage, user_id) VALUES (?,?,?,?,?)', companyId, aid, null, 'applied', recruiterUserId);
  });
  return one('SELECT * FROM applications WHERE id = ?', aid);
}

export function changeStage(companyId, userId, applicationId, stage, { offerStatus } = {}) {
  if (!STAGES.includes(stage)) throw new AIError('Naməlum mərhələ', { status: 400 });
  const a = one('SELECT * FROM applications WHERE id = ? AND company_id = ?', applicationId, companyId);
  if (!a) throw new AIError('Müraciət tapılmadı', { status: 404 });
  tx(() => {
    run(
      "UPDATE applications SET stage = ?, offer_status = COALESCE(?, offer_status), updated_at = datetime('now'), hired_at = CASE WHEN ? = 'hired' THEN datetime('now') ELSE hired_at END WHERE id = ?",
      stage, offerStatus ?? null, stage, applicationId,
    );
    run('INSERT INTO stage_events (company_id, application_id, from_stage, to_stage, user_id) VALUES (?,?,?,?,?)', companyId, applicationId, a.stage, stage, userId);
  });
  webhook(companyId, 'application.stage_changed', { application_id: applicationId, from: a.stage, to: stage });
  return one('SELECT * FROM applications WHERE id = ?', applicationId);
}

export function listApplications(companyId, { vacancyId, candidateId, days } = {}) {
  const where = ['a.company_id = ?'];
  const p = [companyId];
  if (vacancyId) { where.push('a.vacancy_id = ?'); p.push(vacancyId); }
  if (candidateId) { where.push('a.candidate_id = ?'); p.push(candidateId); }
  if (days) { where.push("a.created_at >= datetime('now', ?)"); p.push(`-${Number(days)} days`); }
  return all(
    `SELECT a.*, c.full_name, c.email, v.title AS vacancy_title,
            (SELECT score FROM cv_scores s WHERE s.candidate_id = a.candidate_id AND s.vacancy_id = a.vacancy_id) AS score
     FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id
     WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC LIMIT 1000`, ...p,
  );
}

export function createTask(companyId, userId, { title, due_date, related_entity, related_id }) {
  if (!title) throw new AIError('Tapşırıq adı tələb olunur', { status: 400 });
  const tid = id('task');
  run('INSERT INTO hr_tasks (id, company_id, title, due_date, related_entity, related_id, created_by) VALUES (?,?,?,?,?,?,?)', tid, companyId, String(title).slice(0, 300), due_date || null, related_entity || null, related_id || null, userId);
  return one('SELECT * FROM hr_tasks WHERE id = ?', tid);
}

// Namizədin məlumatlarının tam silinməsi (GDPR/şəxsi məlumatlar qanunu üzrə sorğu)
export function deleteCandidate(companyId, candidateId) {
  const c = one('SELECT id FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId);
  if (!c) throw new AIError('Namizəd tapılmadı', { status: 404 });
  deleteMediaForCandidate(companyId, candidateId); // səs/video faylları diskdən
  tx(() => {
    run('DELETE FROM candidates WHERE id = ?', candidateId); // cascade: applications, scores, interviews, reports, media, testlər, referanslar
    run("UPDATE ai_logs SET ref = 'deleted' WHERE company_id = ? AND ref LIKE ?", companyId, `${candidateId}%`);
  });
  return { deleted: true };
}
