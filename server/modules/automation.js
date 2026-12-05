// 11.1 AI Recruitment Automation Agent — HR-ın aktivləşdirdiyi qaydalar üzrə işləyir.
// Daxili əməliyyatlar (CV analizi, sual hazırlanması, bildiriş, tapşırıq) avtomatik icra olunur;
// namizədə təsir edən əməliyyatlar (mərhələ dəyişmək, müsahibə dəvəti) yalnız "təsdiq gözləyən əməliyyat" kimi yaradılır.
import { config } from '../config.js';
import { one, all, run, id, json, notify, unreadCount } from '../db.js';
import { publish } from '../events.js';
import { scoreCandidate } from './cv.js';
import { generateQuestions } from './interviews.js';
import { cleanupExpiredMedia } from './media.js';
import { toDate } from './common.js';

export const RULES = {
  auto_score: { label: 'Yeni müraciətlərin CV-lərini analiz et', desc: 'Balı olmayan müraciətlər vakansiya üzrə qiymətləndirilir (kredit sərf olunur).', params: { max_per_run: 20 }, ai: true },
  auto_group: { label: 'Namizədləri qruplaşdır və qısa siyahı təklif et', desc: 'Bal həddini keçən "Müraciət" mərhələsindəki namizədlər üçün "Qısa siyahı"ya keçid təsdiqə göndərilir.', params: { threshold: 75 }, ai: false },
  auto_questions: { label: 'Müsahibə sualları hazırla', desc: 'Sual dəsti olmayan açıq vakansiyalar üçün sual dəsti yaradılır (kredit sərf olunur).', params: { count: 8 }, ai: true },
  draft_invites: { label: 'Müsahibə dəvətlərini hazırla', desc: 'Qısa siyahıdakı, müsahibəsi olmayan namizədlər üçün dəvət təsdiqə göndərilir. Təsdiqdən sonra link yaranır.', params: {}, ai: false },
  notify_results: { label: 'Müsahibə nəticələri barədə bildiriş', desc: 'Hazır olan müsahibə hesabatları HR-a bildiriş kimi göndərilir (nəticələr ATS-də artıq saxlanılır).', params: {}, ai: false },
  stale_alerts: { label: 'Gecikən prosesləri aşkarla', desc: 'Uzun açıq qalan vakansiyalar, mərhələdə ilişən namizədlər və cavabsız müsahibələr üçün bildiriş və HR tapşırığı.', params: { vacancy_days: 30, stage_days: 7, interview_days: 5 }, ai: false },
};

export function getRules(companyId) {
  const rows = Object.fromEntries(all('SELECT * FROM automation_rules WHERE company_id = ?', companyId).map((r) => [r.rule, r]));
  const company = one('SELECT automation_paused FROM companies WHERE id = ?', companyId);
  return {
    paused: !!company?.automation_paused,
    interval_min: config.automation.intervalMin,
    rules: Object.entries(RULES).map(([key, d]) => ({ key, label: d.label, desc: d.desc, ai: d.ai, enabled: !!rows[key]?.enabled, params: { ...d.params, ...json(rows[key]?.params, {}) }, updated_at: rows[key]?.updated_at ?? null })),
    last_runs: all('SELECT id, trigger, summary, started_at, finished_at FROM automation_runs WHERE company_id = ? ORDER BY id DESC LIMIT 15', companyId),
  };
}

export function setRule(companyId, userId, rule, { enabled, params }) {
  if (!RULES[rule]) throw Object.assign(new Error('Naməlum qayda'), { status: 400 });
  const clean = {};
  for (const [k, def] of Object.entries(RULES[rule].params)) {
    if (params && k in params) { const n = Number(params[k]); clean[k] = Number.isFinite(n) ? Math.max(1, Math.min(k === 'threshold' ? 100 : 365, Math.round(n))) : def; }
  }
  run(`INSERT INTO automation_rules (company_id, rule, enabled, params, updated_by, updated_at) VALUES (?,?,?,?,?,datetime('now'))
    ON CONFLICT(company_id, rule) DO UPDATE SET enabled = excluded.enabled, params = excluded.params, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  companyId, rule, enabled ? 1 : 0, JSON.stringify(clean), userId);
  return getRules(companyId);
}

export function setPaused(companyId, paused) {
  run('UPDATE companies SET automation_paused = ? WHERE id = ?', paused ? 1 : 0, companyId);
  return getRules(companyId);
}

function propose(companyId, type, payload, summary, dedupe) {
  if (one("SELECT 1 FROM pending_actions WHERE company_id = ? AND type = ? AND status IN ('pending','approved') AND payload LIKE ?", companyId, type, `%${dedupe}%`)) return false;
  run('INSERT INTO pending_actions (id, company_id, user_id, type, payload, summary) VALUES (?,?,?,?,?,?)', id('act'), companyId, 'automation', type, JSON.stringify(payload), `🤖 ${summary}`);
  return true;
}

const daysSince = (d) => (Date.now() - toDate(d).getTime()) / 86400000;

const running = new Set();
export async function runCompany(companyId, trigger = 'schedule') {
  if (running.has(companyId)) return { skipped: 'Agent artıq işləyir' };
  const cfg = getRules(companyId);
  if (cfg.paused && trigger === 'schedule') return { skipped: 'Dayandırılıb' };
  const on = Object.fromEntries(cfg.rules.filter((r) => r.enabled).map((r) => [r.key, r.params]));
  if (!Object.keys(on).length) return { skipped: 'Aktiv qayda yoxdur' };
  running.add(companyId);
  const runId = run('INSERT INTO automation_runs (company_id, trigger, summary) VALUES (?,?,?)', companyId, trigger, 'işləyir…').lastInsertRowid;
  const out = { scored: 0, proposed_shortlist: 0, question_sets: 0, proposed_invites: 0, notifications: 0, tasks: 0, errors: [] };
  const stopOn = (e) => ['insufficient_credits', 'monthly_limit', 'not_configured'].includes(e.code);
  try {
    if (on.auto_score) {
      const apps = all(`SELECT a.candidate_id, a.vacancy_id FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id
        WHERE a.company_id = ? AND v.status = 'open' AND c.parse_status = 'ok' AND a.stage NOT IN ('rejected','withdrawn','hired')
        AND NOT EXISTS (SELECT 1 FROM cv_scores s WHERE s.candidate_id = a.candidate_id AND s.vacancy_id = a.vacancy_id) ORDER BY a.created_at LIMIT ?`, companyId, on.auto_score.max_per_run);
      for (const a of apps) {
        try { await scoreCandidate({ companyId, userId: null, candidateId: a.candidate_id, vacancyId: a.vacancy_id }); out.scored++; } catch (e) { out.errors.push(`CV analizi: ${e.message}`); if (stopOn(e)) break; }
      }
    }
    if (on.auto_group) {
      for (const a of all(`SELECT a.id, c.full_name, v.title, s.score FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id
        JOIN cv_scores s ON s.candidate_id = a.candidate_id AND s.vacancy_id = a.vacancy_id WHERE a.company_id = ? AND a.stage = 'applied' AND s.score >= ?`, companyId, on.auto_group.threshold)) {
        if (propose(companyId, 'change_stage', { application_id: a.id, stage: 'shortlisted' }, `${a.full_name || 'Namizəd'} (${a.title}, bal ${a.score}) — qısa siyahıya keçirmək`, a.id)) out.proposed_shortlist++;
      }
    }
    if (on.auto_questions) {
      for (const v of all("SELECT id, title FROM vacancies v WHERE company_id = ? AND status = 'open' AND NOT EXISTS (SELECT 1 FROM question_sets q WHERE q.vacancy_id = v.id) LIMIT 5", companyId)) {
        try { await generateQuestions({ companyId, userId: null, vacancyId: v.id, count: on.auto_questions.count }); out.question_sets++; } catch (e) { out.errors.push(`Suallar (${v.title}): ${e.message}`); if (stopOn(e)) break; }
      }
    }
    if (on.draft_invites) {
      for (const a of all(`SELECT a.id, a.candidate_id, a.vacancy_id, c.full_name, v.title,
          (SELECT id FROM question_sets q WHERE q.vacancy_id = a.vacancy_id ORDER BY created_at DESC LIMIT 1) AS qs
        FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id
        WHERE a.company_id = ? AND a.stage = 'shortlisted' AND NOT EXISTS (SELECT 1 FROM interviews i WHERE i.candidate_id = a.candidate_id AND i.vacancy_id = a.vacancy_id AND i.status != 'cancelled')`, companyId)) {
        if (propose(companyId, 'create_interview', { candidate_id: a.candidate_id, vacancy_id: a.vacancy_id, question_set_id: a.qs || undefined, application_ref: a.id }, `${a.full_name || 'Namizəd'} üçün "${a.title}" yazılı müsahibə linki yaratmaq`, a.id)) out.proposed_invites++;
      }
    }
    if (on.notify_results) {
      for (const r of all(`SELECT i.id, c.full_name, v.title, rp.overall FROM interview_reports rp JOIN interviews i ON i.id = rp.interview_id JOIN candidates c ON c.id = i.candidate_id LEFT JOIN vacancies v ON v.id = i.vacancy_id
        WHERE i.company_id = ? AND rp.created_at >= datetime('now','-14 days')`, companyId)) {
        const before = one('SELECT COUNT(*) AS n FROM notifications WHERE company_id = ?', companyId).n;
        notify(companyId, { kind: 'interview_report', title: `Müsahibə hesabatı hazırdır: ${r.full_name || 'namizəd'}`, body: `${r.title || ''} · ümumi bal ${r.overall ?? '—'}`, link: `#/interviews/${r.id}`, dedupeKey: `ivrep:${r.id}` });
        if (one('SELECT COUNT(*) AS n FROM notifications WHERE company_id = ?', companyId).n > before) out.notifications++;
      }
    }
    if (on.stale_alerts) {
      const p = on.stale_alerts;
      const items = [];
      for (const v of all("SELECT id, title, created_at FROM vacancies WHERE company_id = ? AND status = 'open'", companyId)) {
        const d = Math.round(daysSince(v.created_at));
        if (d > p.vacancy_days) items.push({ key: `stale:vac:${v.id}:${Math.floor(d / 7)}`, title: `"${v.title}" vakansiyası ${d} gündür açıqdır`, link: `#/vacancies/${v.id}`, entity: 'vacancy', id: v.id });
      }
      for (const a of all("SELECT a.id, a.stage, a.updated_at, a.created_at, c.full_name, v.title FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id WHERE a.company_id = ? AND a.stage IN ('applied','screened','shortlisted','interview','offer')", companyId)) {
        const d = Math.round(daysSince(a.updated_at || a.created_at));
        if (d > p.stage_days) items.push({ key: `stale:app:${a.id}:${a.stage}`, title: `${a.full_name || 'Namizəd'} (${a.title}) ${d} gündür "${a.stage}" mərhələsindədir`, link: '#/candidates', entity: 'application', id: a.id });
      }
      for (const i of all("SELECT i.id, i.created_at, c.full_name FROM interviews i JOIN candidates c ON c.id = i.candidate_id WHERE i.company_id = ? AND i.status IN ('invited','in_progress')", companyId)) {
        const d = Math.round(daysSince(i.created_at));
        if (d > p.interview_days) items.push({ key: `stale:iv:${i.id}`, title: `${i.full_name || 'Namizəd'} müsahibəni ${d} gündür tamamlamayıb`, link: `#/interviews/${i.id}`, entity: 'interview', id: i.id });
      }
      for (const it of items.slice(0, 50)) {
        const exists = one('SELECT 1 FROM notifications WHERE company_id = ? AND dedupe_key = ?', companyId, it.key);
        if (exists) continue;
        notify(companyId, { kind: 'stale', title: it.title, link: it.link, dedupeKey: it.key });
        run('INSERT INTO hr_tasks (id, company_id, title, related_entity, related_id, created_by) VALUES (?,?,?,?,?,?)', id('task'), companyId, `Yoxla: ${it.title}`.slice(0, 300), it.entity, it.id, 'automation');
        out.notifications++; out.tasks++;
      }
    }
    if (out.proposed_shortlist + out.proposed_invites > 0) {
      notify(companyId, { kind: 'approval', title: `${out.proposed_shortlist + out.proposed_invites} əməliyyat təsdiqinizi gözləyir`, body: 'Avtomatlaşdırma agenti təklif etdi', link: '#/automation', dedupeKey: `appr:${runId}` });
    }
  } finally {
    running.delete(companyId);
    const summary = [
      out.scored && `${out.scored} CV analiz edildi`, out.proposed_shortlist && `${out.proposed_shortlist} qısa siyahı təklifi`, out.question_sets && `${out.question_sets} sual dəsti`,
      out.proposed_invites && `${out.proposed_invites} dəvət təklifi`, out.notifications && `${out.notifications} bildiriş`, out.errors.length && `${out.errors.length} xəta`,
    ].filter(Boolean).join(', ') || 'Yeni iş tapılmadı';
    run("UPDATE automation_runs SET summary = ?, details = ?, finished_at = datetime('now') WHERE id = ?", summary, JSON.stringify(out), runId);
  }
  return out;
}

// Fon planlayıcısı: aktiv qaydası olan və dayandırılmamış şirkətlər; həmçinin vaxtı bitmiş media fayllarının silinməsi
let timer = null;
export function startScheduler() {
  if (timer || config.env === 'test') return;
  const tick = async () => {
    try { cleanupExpiredMedia(); } catch (e) { console.error('media cleanup', e.message); }
    const companies = all('SELECT DISTINCT r.company_id FROM automation_rules r JOIN companies c ON c.id = r.company_id WHERE r.enabled = 1 AND c.automation_paused = 0');
    for (const c of companies) {
      try { await runCompany(c.company_id, 'schedule'); } catch (e) { console.error('automation', c.company_id, e.message); }
    }
  };
  timer = setInterval(tick, Math.max(1, config.automation.intervalMin) * 60000);
  timer.unref?.();
  setTimeout(tick, 30000).unref?.();
}

// ---------- Bildirişlər ----------
export function listNotifications(companyId, { unread, limit = 100 } = {}) {
  return {
    unread: unreadCount(companyId),
    items: all(`SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE company_id = ? ${unread ? 'AND read_at IS NULL' : ''} ORDER BY id DESC LIMIT ?`, companyId, Math.min(100, Math.max(1, Number(limit) || 100))),
  };
}
export function markRead(companyId, notifId = null) {
  if (notifId) run("UPDATE notifications SET read_at = datetime('now') WHERE company_id = ? AND id = ?", companyId, Number(notifId));
  else run("UPDATE notifications SET read_at = datetime('now') WHERE company_id = ? AND read_at IS NULL", companyId);
  const unread = unreadCount(companyId);
  // Eyni şirkətin digər açıq panellərində də sayğac yenilənir
  publish(companyId, 'unread', { unread });
  return { ok: true, unread };
}
