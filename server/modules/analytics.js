// 7. AI Recruitment Analytics — real ATS məlumatlarından hesablanan göstəricilər + AI şərhi.
import { aiCall } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { all } from '../db.js';

const STAGE_ORDER = ['applied', 'screened', 'shortlisted', 'interview', 'offer', 'hired'];
const rank = (s) => STAGE_ORDER.indexOf(s);
const days = (a, b) => (new Date(b + (b.endsWith('Z') ? '' : 'Z')) - new Date(a + (a.endsWith('Z') ? '' : 'Z'))) / 86400000;
const avg = (arr) => (arr.length ? Math.round((arr.reduce((x, y) => x + y, 0) / arr.length) * 10) / 10 : null);
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

export function metrics(companyId, f = {}) {
  const where = ['a.company_id = ?'];
  const p = [companyId];
  if (f.from) { where.push('a.created_at >= ?'); p.push(f.from); }
  if (f.to) { where.push("a.created_at < date(?, '+1 day')"); p.push(f.to); }
  if (f.department) { where.push('v.department = ?'); p.push(f.department); }
  if (f.vacancy_id) { where.push('a.vacancy_id = ?'); p.push(f.vacancy_id); }
  if (f.recruiter) { where.push('a.recruiter_user_id = ?'); p.push(f.recruiter); }
  if (f.source) { where.push('a.source = ?'); p.push(f.source); }
  if (f.stage) { where.push('a.stage = ?'); p.push(f.stage); }

  const apps = all(
    `SELECT a.*, v.title AS vacancy_title, v.department, v.created_at AS vacancy_created, v.closed_at, v.status AS vacancy_status,
            (SELECT MAX(score) FROM cv_scores s WHERE s.candidate_id = a.candidate_id AND s.vacancy_id = a.vacancy_id) AS score,
            (SELECT MAX(CASE to_stage ${STAGE_ORDER.map((s, i) => `WHEN '${s}' THEN ${i}`).join(' ')} ELSE -1 END) FROM stage_events e WHERE e.application_id = a.id) AS max_rank_events,
            u.name AS recruiter_name
     FROM applications a JOIN vacancies v ON v.id = a.vacancy_id LEFT JOIN users u ON u.id = a.recruiter_user_id
     WHERE ${where.join(' AND ')}`, ...p,
  ).map((a) => ({ ...a, reached: Math.max(rank(a.stage), a.max_rank_events ?? -1) }));

  const total = apps.length;
  const reachedCount = (stage) => apps.filter((a) => a.reached >= rank(stage)).length;
  const hired = apps.filter((a) => a.stage === 'hired');
  const timeToHire = avg(hired.filter((a) => a.hired_at).map((a) => days(a.created_at, a.hired_at)));

  const vacancyIds = [...new Set(apps.map((a) => a.vacancy_id))];
  const fills = vacancyIds.map((vid) => {
    const vh = hired.filter((a) => a.vacancy_id === vid && a.hired_at).sort((x, y) => x.hired_at.localeCompare(y.hired_at))[0];
    return vh ? days(vh.vacancy_created, vh.hired_at) : null;
  }).filter((x) => x !== null);

  const costs = apps.filter((a) => a.cost != null);
  const totalCost = costs.reduce((s, a) => s + a.cost, 0);

  const offers = apps.filter((a) => a.reached >= rank('offer'));
  const offerDecided = offers.filter((a) => a.stage === 'hired' || a.offer_status === 'declined' || a.offer_status === 'accepted');

  const group = (key) => {
    const m = new Map();
    for (const a of apps) {
      const k = a[key] ?? '—';
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(a);
    }
    return [...m.entries()].map(([k, list]) => ({
      key: k,
      applications: list.length,
      shortlisted: list.filter((a) => a.reached >= rank('shortlisted')).length,
      interviews: list.filter((a) => a.reached >= rank('interview')).length,
      hires: list.filter((a) => a.stage === 'hired').length,
      avg_score: avg(list.map((a) => a.score).filter((x) => x != null)),
      quality_rate: pct(list.filter((a) => a.reached >= rank('shortlisted')).length, list.length),
    })).sort((a, b) => b.applications - a.applications);
  };

  const vacancyPerf = group('vacancy_id').map((g) => {
    const a0 = apps.find((a) => a.vacancy_id === g.key);
    return { ...g, title: a0?.vacancy_title, department: a0?.department, status: a0?.vacancy_status, days_open: Math.round(days(a0.vacancy_created, a0.closed_at || new Date().toISOString())) };
  });

  const pipeline = STAGE_ORDER.map((s) => ({ stage: s, current: apps.filter((a) => a.stage === s).length, reached: reachedCount(s) }));
  pipeline.push({ stage: 'rejected', current: apps.filter((a) => a.stage === 'rejected').length, reached: null });

  // Mərhələlər üzrə itki (namizədlər harada prosesi tərk edir)
  const dropoff = STAGE_ORDER.slice(0, -1).map((s, i) => {
    const r = reachedCount(s);
    const next = reachedCount(STAGE_ORDER[i + 1]);
    return { from: s, to: STAGE_ORDER[i + 1], reached: r, advanced: next, drop_rate: pct(r - next, r) };
  });

  // Risk siqnalları
  const now = new Date().toISOString();
  const openVacancies = all("SELECT id, title, department, created_at FROM vacancies WHERE company_id = ? AND status = 'open'", companyId);
  const risks = [
    ...openVacancies.filter((v) => days(v.created_at, now) > 30).map((v) => ({ type: 'long_open', severity: 'medium', text: `"${v.title}" vakansiyası ${Math.round(days(v.created_at, now))} gündür açıqdır`, ref: v.id })),
    ...openVacancies.filter((v) => !apps.some((a) => a.vacancy_id === v.id) && days(v.created_at, now) > 7).map((v) => ({ type: 'no_applicants', severity: 'high', text: `"${v.title}" üçün 7 gündən çox müraciət yoxdur`, ref: v.id })),
    ...apps.filter((a) => ['interview', 'offer'].includes(a.stage) && days(a.updated_at || a.created_at, now) > 7).slice(0, 20).map((a) => ({ type: 'stuck', severity: 'medium', text: `"${a.vacancy_title}" — namizəd ${Math.round(days(a.updated_at || a.created_at, now))} gündür "${a.stage}" mərhələsindədir`, ref: a.id })),
  ];

  return {
    filters: f,
    totals: { applications: total, hires: hired.length, open_vacancies: openVacancies.length },
    kpis: {
      time_to_hire_days: timeToHire,
      time_to_fill_days: avg(fills),
      cost_per_hire: hired.length && costs.length ? Math.round(totalCost / hired.length) : null,
      application_conversion_rate: pct(reachedCount('shortlisted'), total),
      interview_conversion_rate: pct(reachedCount('offer'), reachedCount('interview')),
      offer_acceptance_rate: pct(hired.length, offerDecided.length || offers.length),
    },
    notes: {
      cost_per_hire: costs.length ? null : 'Xərc məlumatı daxil edilməyib (applications.cost).',
    },
    pipeline,
    dropoff,
    sources: group('source'),
    departments: group('department'),
    recruiters: group('recruiter_name'),
    vacancies: vacancyPerf,
    risks,
  };
}

const INSIGHT_SCHEMA = S.obj({
  headline: S.str(),
  findings: S.arr(S.obj({ title: S.str(), detail: S.str('Rəqəmlərlə əsaslandır'), severity: S.enum(['high', 'medium', 'low']) })),
  recommendations: S.arr(S.str()),
});

export async function insights({ companyId, userId, filters }) {
  const m = metrics(companyId, filters);
  const { data } = await aiCall({
    companyId, userId, service: 'analytics_insight', tier: 'smart', maxTokens: 4000,
    system: 'Sən işə qəbul analitiki kimi HR direktoruna qısa və konkret nəticələr təqdim edirsən. YALNIZ verilən rəqəmlərə əsaslan, rəqəm uydurma; məlumat azdırsa bunu açıq de. Cavab Azərbaycan dilində.',
    prompt: `Göstəricilər (JSON):\n${JSON.stringify({ ...m, vacancies: m.vacancies.slice(0, 30) }).slice(0, 40000)}\n\nSuallar: hansı vakansiyanın bağlanması uzun çəkir, hansı mənbə keyfiyyətli namizəd gətirir, hansı departamentdə gecikmə var, namizədlər hansı mərhələdə prosesi tərk edir?`,
    schema: INSIGHT_SCHEMA,
  });
  return { metrics: m, insights: data };
}
