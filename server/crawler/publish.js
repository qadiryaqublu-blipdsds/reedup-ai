// Crawler → aqreqator körpüsü.
// Birləşdirilmiş hər vakansiya (crawl_jobs) bir şirkətin aqreqator moderasiya növbəsinə "pending" kimi düşür.
// Dərc yalnız insan təsdiqindən sonra olur. Lentdə qısa çıxarış + mənbə linki göstərilir (tam mətn yox).
import { config } from '../config.js';
import { one, all, run, id, tx } from '../db.js';
import { normText, companyNorm, cityNorm } from './normalize.js';
import { isSameJob } from './store.js';

const SOFTON = 'softon';

// Eyni vakansiya həm partnyor API / rəsmi RSS-dən, həm də crawler-dən gələ bilər.
// Rəsmi mənbə üstündür: onun aktiv (gözləyən və ya təsdiqli) elanı varsa, crawler-in eyni elanı lentə çıxmır.
// Müqayisə crawler-in öz birləşdirmə qaydası ilədir: şirkət + şəhər eyni, vəzifə adı (və mətn) oxşar.
function officialIndex(companyId) {
  const index = new Map();
  for (const r of all(
    `SELECT title, employer, location, description FROM aggregator_jobs
     WHERE company_id = ? AND crawl_job_id IS NULL AND status IN ('pending','approved')`, companyId,
  )) {
    const cn = companyNorm(r.employer || '');
    if (!cn) continue; // şirkəti bilinməyən elan birləşdirilmir (səhv birləşmə riski)
    const key = `${cn}|${cityNorm(r.location || '')}`;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push({ title_norm: normText(r.title), description: r.description || '' });
  }
  return index;
}
function hasOfficialTwin(index, job) {
  const cn = companyNorm(job.company || '');
  if (!cn) return false;
  const cands = index.get(`${cn}|${cityNorm(job.city || '')}`);
  return !!cands?.some((c) => isSameJob({ title: job.title, description: job.description || '' }, c));
}

// Partnyor/RSS elanı gələndə dərhal çağırılır: crawler-in eyni elanını gizlədir (expired).
// Rəsmi elan sonra silinsə, növbəti crawler işləməsində crawler elanı yenidən moderasiyaya qayıdır.
export function hideCrawlerDuplicates(companyId) {
  const index = officialIndex(companyId);
  if (!index.size) return 0;
  let hidden = 0;
  for (const r of all(
    `SELECT a.id, c.title, c.company, c.city, c.description FROM aggregator_jobs a JOIN crawl_jobs c ON c.id = a.crawl_job_id
     WHERE a.company_id = ? AND a.status IN ('pending','approved')`, companyId,
  )) {
    if (!hasOfficialTwin(index, r)) continue;
    run("UPDATE aggregator_jobs SET status = 'expired', moderated_by = NULL, moderated_at = NULL, updated_at = datetime('now') WHERE id = ?", r.id);
    hidden++;
  }
  return hidden;
}
const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s || null);

// Crawler vakansiyalarının düşdüyü şirkət, üstünlük sırası ilə:
// 1) CRAWLER_COMPANY_ID, 2) paneldə "bu şirkətə bağla" ilə seçilmiş şirkət, 3) bazada yeganə şirkət
export function targetCompanyId() {
  const wanted = config.crawler.companyId;
  if (wanted) return one('SELECT id FROM companies WHERE id = ?', wanted)?.id || null;
  const claimed = one("SELECT c.id FROM crawl_meta m JOIN companies c ON c.id = m.value WHERE m.key = 'company_id'")?.id;
  if (claimed) return claimed;
  const rows = all('SELECT id FROM companies ORDER BY created_at LIMIT 2');
  return rows.length === 1 ? rows[0].id : null;
}

// Hələ heç bir şirkət seçilməyibsə, şirkət sahibi toplayıcını öz şirkətinə bağlaya bilər (bir dəfə).
// Sonra dəyişmək yalnız serverdə CRAWLER_COMPANY_ID ilə mümkündür.
export function canClaim() {
  return !config.crawler.companyId && !targetCompanyId();
}
export function claimCompany(companyId) {
  if (!canClaim()) return false;
  run("INSERT INTO crawl_meta (key, value) VALUES ('company_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", companyId);
  return true;
}

function rightsFor(connector) {
  if (connector?.id === SOFTON) {
    return { note: 'Rəsmi API: Softon.dev (mənbə linki saxlanılır)', terms: connector.tos?.url || connector.homepage };
  }
  const checked = connector.tos?.checkedAt ? ` (${connector.tos.checkedAt})` : '';
  return {
    note: `Açıq səhifə: robots.txt və istifadə şərtləri yoxlanılıb${checked}. Qısa çıxarış + mənbə linki.`,
    terms: connector?.tos?.url || connector?.homepage || null,
  };
}

// connectors: engine-in yüklədiyi Map (id → connector)
export function publishCrawlerJobs(connectors = new Map(), { companyId = targetCompanyId() } = {}) {
  if (!companyId) return { skipped: 'Şirkət seçilməyib (CRAWLER_COMPANY_ID)' };
  const stats = { created: 0, updated: 0, expired: 0, reopened: 0, removed: 0, duplicates: 0 };
  const official = officialIndex(companyId);
  // Aktiv vakansiyalar + aqreqatorda hələ bağlanmamış sətri olan arxiv vakansiyaları
  const jobs = all(
    `SELECT c.*, a.id AS agg_id, a.status AS agg_status, a.title AS agg_title, a.employer AS agg_employer, a.location AS agg_location
     FROM crawl_jobs c LEFT JOIN aggregator_jobs a ON a.company_id = ? AND a.crawl_job_id = c.id
     WHERE c.status = 'active' OR (a.id IS NOT NULL AND a.status IN ('pending','approved','expired'))`,
    companyId,
  );
  tx(() => {
    for (const j of jobs) {
      const postings = all(
        `SELECT source_id, url, status, ai_allowed FROM crawl_postings WHERE job_id = ? AND status != 'removed'
         ORDER BY status = 'active' DESC, source_id = ? ASC, ai_allowed DESC, length(description) DESC`,
        j.id, SOFTON,
      );
      if (!postings.length) { // bütün elanlar silinib (opt-out, 410) — lentdən çıxar, mətni saxlama
        if (j.agg_id && j.agg_status !== 'removed') {
          run("UPDATE aggregator_jobs SET status = 'removed', description = NULL, updated_at = datetime('now') WHERE id = ?", j.agg_id);
          stats.removed++;
        }
        continue;
      }
      const best = postings[0];
      const connector = connectors.get(best.source_id);
      const sources = [...new Set(postings.filter((p) => p.status === 'active').map((p) => connectors.get(p.source_id)?.name || p.source_id))];
      const sourceName = clip(sources.length > 1 ? `${sources[0]} +${sources.length - 1}` : sources[0] || connector?.name || best.source_id, 200);
      const rights = rightsFor(connector);
      const excerpt = clip(j.description, best.source_id === SOFTON ? 2000 : 500);
      const aiAllowed = j.ai_allowed && postings.every((p) => p.ai_allowed) ? 1 : 0;
      const fields = [j.title, j.company, j.city, j.employment_type, excerpt, j.salary_min, j.salary_max, j.salary_currency,
        j.posted_at, best.url, sourceName, rights.note, rights.terms, aiAllowed];

      const duplicate = j.status === 'active' && hasOfficialTwin(official, j);
      if (duplicate) stats.duplicates++;

      if (!j.agg_id) {
        if (j.status !== 'active' || duplicate) continue;
        run(
          `INSERT INTO aggregator_jobs (title, employer, location, employment_type, description, salary_min, salary_max, currency,
             published_at, source_url, source_name, rights_note, terms_url, ai_allowed,
             id, company_id, fingerprint, crawl_job_id, origin, status, rights_confirmed)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, ?,?,?,?, 'feed', 'pending', 1)`,
          ...fields, id('job'), companyId, `crawl:${j.id}`, j.id,
        );
        stats.created++;
        continue;
      }
      // Status: arxivə düşən → expired; yenidən açılan → pending; başlıq/şirkət/şəhər dəyişən təsdiqli → yenidən yoxlama
      // Rəsmi mənbədə eyni elan var → gizlət (expired); rəsmi elan yox olanda aşağıdakı "yenidən açılan" qaydası onu qaytarır
      let status = j.agg_status;
      if (duplicate) { if (status !== 'removed' && status !== 'rejected') status = 'expired'; }
      else if (j.status !== 'active' && ['pending', 'approved'].includes(status)) { status = 'expired'; stats.expired++; }
      else if (j.status === 'active' && status === 'expired') { status = 'pending'; stats.reopened++; }
      else if (status === 'approved' && (j.title !== j.agg_title || (j.company || null) !== j.agg_employer || (j.city || null) !== j.agg_location)) status = 'pending';
      run(
        `UPDATE aggregator_jobs SET title = ?, employer = ?, location = ?, employment_type = ?, description = ?, salary_min = ?,
           salary_max = ?, currency = ?, published_at = ?, source_url = ?, source_name = ?, rights_note = ?, terms_url = ?, ai_allowed = ?,
           rights_confirmed = 1, status = ?,
           moderated_by = CASE WHEN ? = 'pending' THEN NULL ELSE moderated_by END,
           moderated_at = CASE WHEN ? = 'pending' THEN NULL ELSE moderated_at END,
           updated_at = datetime('now')
         WHERE id = ?`,
        ...fields, status, status, status, j.agg_id,
      );
      stats.updated++;
    }
  });
  return stats;
}

// Aqreqator panelində göstərmək üçün crawler mənbələrinin qısa xülasəsi
export function crawlerSummary(companyId) {
  const sources = all(
    `SELECT s.id, s.name, s.status, s.status_reason, s.ai_allowed, s.last_ok_at, s.last_run_at, s.last_error,
       (SELECT COUNT(*) FROM crawl_postings p WHERE p.source_id = s.id AND p.status = 'active') AS active_postings,
       (SELECT COUNT(DISTINCT a.id) FROM crawl_postings p JOIN aggregator_jobs a ON a.crawl_job_id = p.job_id AND a.company_id = ?
          WHERE p.source_id = s.id AND p.status = 'active' AND a.status = 'pending') AS pending_jobs
     FROM crawl_sources s ORDER BY s.status = 'active' DESC, s.id`,
    companyId,
  );
  // Hər mənbənin son işləməsinin nəticəsi — panel real vəziyyəti göstərsin
  const lastRun = (sourceId) => one(
    `SELECT status, trigger, started_at, finished_at, listed, fetched, created, updated, closed, note
     FROM crawl_runs WHERE source_id = ? ORDER BY id DESC LIMIT 1`, sourceId,
  ) || null;
  const lock = one("SELECT value FROM crawl_meta WHERE key = 'lock'")?.value;
  const running = (!!lock && lock > new Date().toISOString())
    || !!one("SELECT 1 FROM crawl_runs WHERE status = 'running' AND started_at >= datetime('now', '-1 hour') LIMIT 1");
  const last = one("SELECT max(started_at) AS started_at, max(finished_at) AS finished_at FROM crawl_runs WHERE status != 'skipped'");
  return {
    enabled: config.crawler.enabled,
    linked: targetCompanyId() === companyId,
    claimable: canClaim(),
    hourBaku: config.crawler.hourBaku,
    running,
    lastStartedAt: last?.started_at || null,
    lastFinishedAt: last?.finished_at || null,
    totals: {
      active_jobs: one("SELECT COUNT(*) n FROM crawl_jobs WHERE status = 'active'").n,
      pending: one("SELECT COUNT(*) n FROM aggregator_jobs WHERE company_id = ? AND crawl_job_id IS NOT NULL AND status = 'pending'", companyId).n,
      approved: one("SELECT COUNT(*) n FROM aggregator_jobs WHERE company_id = ? AND crawl_job_id IS NOT NULL AND status = 'approved'", companyId).n,
    },
    sources: sources.map((s) => ({ ...s, last_run: lastRun(s.id) })),
  };
}
