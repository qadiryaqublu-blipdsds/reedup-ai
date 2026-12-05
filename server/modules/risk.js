// 11.4 AI Recruitment Risk Monitor: uzun açıq qalan vakansiyalar, namizəd axınındakı problemlər, müsahibə gecikmələri,
// təklifdən imtina statistikası və riskli mərhələlər. Göstəricilər deterministik hesablanır; AI yalnız şərh verir.
import { aiCall } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { all } from '../db.js';
import { toDate } from './common.js';

const STAGES = ['applied', 'screened', 'shortlisted', 'interview', 'offer', 'hired'];
const LABEL = { applied: 'Müraciət', screened: 'Baxıldı', shortlisted: 'Qısa siyahı', interview: 'Müsahibə', offer: 'Təklif', hired: 'İşə qəbul' };
const daysBetween = (a, b = new Date()) => (toDate(b instanceof Date ? b.toISOString() : b) - toDate(a)) / 86400000;
const median = (arr) => { const a = [...arr].sort((x, y) => x - y); if (!a.length) return null; return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

export function monitor(companyId) {
  const now = new Date();
  const vacs = all('SELECT id, title, department, status, created_at, closed_at FROM vacancies WHERE company_id = ?', companyId);
  const apps = all('SELECT a.id, a.vacancy_id, a.stage, a.offer_status, a.created_at, a.updated_at, a.hired_at, v.title FROM applications a JOIN vacancies v ON v.id = a.vacancy_id WHERE a.company_id = ?', companyId);
  const events = all('SELECT application_id, from_stage, to_stage, at FROM stage_events WHERE company_id = ? ORDER BY application_id, at', companyId);
  const risks = [];

  // 1. Uzun açıq qalan vakansiyalar — şirkətin öz bağlanma median müddəti ilə müqayisə (yoxdursa 30 gün)
  const fills = vacs.filter((v) => v.closed_at).map((v) => daysBetween(v.created_at, v.closed_at));
  const fillMedian = median(fills);
  const threshold = Math.max(21, Math.round((fillMedian ?? 30) * 1.3));
  const longOpen = vacs.filter((v) => v.status === 'open').map((v) => ({ id: v.id, title: v.title, department: v.department, days_open: Math.round(daysBetween(v.created_at)), applications: apps.filter((a) => a.vacancy_id === v.id).length }))
    .filter((v) => v.days_open > threshold).sort((a, b) => b.days_open - a.days_open);
  for (const v of longOpen) risks.push({ type: 'long_open', severity: v.days_open > threshold * 2 ? 'high' : 'medium', text: `"${v.title}" ${v.days_open} gündür açıqdır (hədd ${threshold} gün), ${v.applications} müraciət`, ref: v.id });

  // 2. Namizəd axını: müraciətsiz vakansiyalar, baxılmamış müraciətlər, yüksək itki mərhələsi
  for (const v of vacs.filter((x) => x.status === 'open')) {
    const va = apps.filter((a) => a.vacancy_id === v.id);
    if (!va.length && daysBetween(v.created_at) > 7) risks.push({ type: 'no_flow', severity: 'high', text: `"${v.title}" üçün ${Math.round(daysBetween(v.created_at))} gündə heç bir müraciət yoxdur`, ref: v.id });
    const unreviewed = va.filter((a) => a.stage === 'applied' && daysBetween(a.created_at) > 5).length;
    if (unreviewed >= 3) risks.push({ type: 'backlog', severity: 'medium', text: `"${v.title}": ${unreviewed} müraciətə 5 gündən çoxdur baxılmayıb`, ref: v.id });
  }
  const reached = (s) => apps.filter((a) => STAGES.indexOf(a.stage) >= STAGES.indexOf(s) || events.some((e) => e.application_id === a.id && e.to_stage === s)).length;
  const funnel = STAGES.map((s) => ({ stage: s, label: LABEL[s], reached: reached(s) }));
  const drops = funnel.slice(0, -1).map((f, i) => ({ from: f.label, to: funnel[i + 1].label, reached: f.reached, advanced: funnel[i + 1].reached, drop_pct: f.reached ? Math.round((1 - funnel[i + 1].reached / f.reached) * 100) : null }));
  for (const d of drops.filter((x) => x.reached >= 5 && x.drop_pct >= 80)) risks.push({ type: 'funnel_drop', severity: 'medium', text: `"${d.from}" → "${d.to}" keçidində itki ${d.drop_pct}% (${d.reached} → ${d.advanced})` });

  // 3. Müsahibə gecikmələri
  const ivs = all("SELECT i.id, i.status, i.created_at, i.completed_at, i.application_id, c.full_name FROM interviews i JOIN candidates c ON c.id = i.candidate_id WHERE i.company_id = ? AND i.status IN ('invited','in_progress','completed')", companyId);
  const pending = ivs.filter((i) => i.status !== 'completed' && daysBetween(i.created_at) > 5);
  for (const i of pending.slice(0, 20)) risks.push({ type: 'interview_pending', severity: 'medium', text: `${i.full_name || 'Namizəd'} müsahibəni ${Math.round(daysBetween(i.created_at))} gündür tamamlamayıb`, ref: i.id });
  const noDecision = ivs.filter((i) => i.status === 'completed' && i.application_id && daysBetween(i.completed_at) > 5 && apps.find((a) => a.id === i.application_id)?.stage === 'interview');
  for (const i of noDecision.slice(0, 20)) risks.push({ type: 'interview_no_decision', severity: 'medium', text: `${i.full_name || 'Namizəd'}: müsahibədən ${Math.round(daysBetween(i.completed_at))} gün keçib, qərar verilməyib`, ref: i.id });
  const reportMissing = all("SELECT COUNT(*) AS n FROM interviews i WHERE i.company_id = ? AND i.status = 'completed' AND NOT EXISTS (SELECT 1 FROM interview_reports r WHERE r.interview_id = i.id) AND i.completed_at < datetime('now','-1 hour')", companyId)[0].n;
  if (reportMissing) risks.push({ type: 'report_missing', severity: 'low', text: `${reportMissing} tamamlanmış müsahibənin hesabatı hazırlanmayıb (AI müsahibə bölməsindən yenidən yaradın)` });

  // 4. Təklifdən imtina
  const offers = apps.filter((a) => a.stage === 'offer' || a.stage === 'hired' || a.offer_status);
  const declined = offers.filter((a) => a.offer_status === 'declined').length;
  const accepted = offers.filter((a) => a.stage === 'hired' || a.offer_status === 'accepted').length;
  const offerStats = { offers: offers.length, accepted, declined, decline_rate: accepted + declined ? Math.round(declined / (accepted + declined) * 100) : null, waiting: offers.filter((a) => a.stage === 'offer' && !a.offer_status).length };
  if (offerStats.decline_rate != null && accepted + declined >= 3 && offerStats.decline_rate >= 30) risks.push({ type: 'offer_decline', severity: 'high', text: `Təkliflərin ${offerStats.decline_rate}%-i rədd edilib (${declined}/${accepted + declined}) — əməkhaqqı və təklif şərtlərini yoxlayın` });
  for (const a of apps.filter((x) => x.stage === 'offer' && daysBetween(x.updated_at || x.created_at) > 7).slice(0, 10)) risks.push({ type: 'offer_waiting', severity: 'medium', text: `"${a.title}": təklif ${Math.round(daysBetween(a.updated_at || a.created_at))} gündür cavabsızdır`, ref: a.id });

  // 5. Riskli mərhələlər: hər mərhələdə orta qalma müddəti (mərhələ hadisələrindən)
  const dwell = {};
  const byApp = {};
  for (const e of events) (byApp[e.application_id] ??= []).push(e);
  for (const list of Object.values(byApp)) {
    for (let i = 0; i < list.length; i++) {
      const s = list[i].to_stage;
      if (!STAGES.includes(s) || s === 'hired') continue;
      const end = list[i + 1]?.at;
      const app = apps.find((a) => a.id === list[i].application_id);
      if (!end && app && ['rejected', 'withdrawn'].includes(app.stage)) continue;
      (dwell[s] ??= []).push(daysBetween(list[i].at, end || now));
    }
  }
  const stages = STAGES.filter((s) => s !== 'hired').map((s) => ({ stage: s, label: LABEL[s], avg_days: r1(dwell[s]?.length ? dwell[s].reduce((x, y) => x + y, 0) / dwell[s].length : null), samples: dwell[s]?.length || 0, current: apps.filter((a) => a.stage === s).length }));
  const slowest = stages.filter((s) => s.samples >= 3 && s.avg_days != null).sort((a, b) => b.avg_days - a.avg_days)[0];
  if (slowest && slowest.avg_days > 7) risks.push({ type: 'slow_stage', severity: slowest.avg_days > 14 ? 'high' : 'medium', text: `Ən ləng mərhələ: "${slowest.label}" — orta ${slowest.avg_days} gün` });

  const order = { high: 0, medium: 1, low: 2 };
  risks.sort((a, b) => order[a.severity] - order[b.severity]);
  const score = Math.min(100, risks.reduce((s, r) => s + (r.severity === 'high' ? 15 : r.severity === 'medium' ? 6 : 2), 0));
  return {
    level: score >= 50 ? 'high' : score >= 20 ? 'medium' : 'low', score, risks,
    long_open: longOpen, threshold_days: threshold, fill_median_days: r1(fillMedian),
    funnel, drops, interviews: { pending: pending.length, no_decision: noDecision.length, report_missing: reportMissing }, offers: offerStats, stages,
  };
}

const SCHEMA = S.obj({ headline: S.str(), top_risks: S.arr(S.obj({ title: S.str(), why: S.str('Rəqəmlərə istinadla'), action: S.str() })), quick_wins: S.arr(S.str()) });
export async function insights({ companyId, userId }) {
  const m = monitor(companyId);
  const { data } = await aiCall({
    companyId, userId, service: 'risk_insight', tier: 'smart', maxTokens: 3000,
    system: 'Sən işə qəbul prosesinin risk analitikisən. YALNIZ verilən göstəricilərə əsaslan, rəqəm uydurma; məlumat azdırsa bunu de. Konkret, icra oluna bilən addımlar təklif et. Azərbaycan dilində.',
    prompt: JSON.stringify({ ...m, risks: m.risks.slice(0, 40) }).slice(0, 40000),
    schema: SCHEMA,
  });
  return { ...m, insights: data };
}
