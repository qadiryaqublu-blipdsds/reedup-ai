// Elanların bazaya yazılması və dublikatların birləşdirilməsi.
// posting = bir mənbədəki elan; job = bir və ya bir neçə mənbədəki eyni vakansiya (bütün mənbə linkləri saxlanılır).
import { one, all, run, id, tx } from '../db.js';
import { normText, companyNorm, cityNorm } from './normalize.js';

const tokens = (s) => new Set(normText(s).split(' ').filter((w) => w.length > 1));
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
function shingles(s, k = 3) {
  const w = normText(s).split(' ').filter(Boolean);
  const out = new Set();
  for (let i = 0; i + k <= w.length; i++) out.add(w.slice(i, i + k).join(' '));
  return out;
}

// Eyni vakansiyadırmı? Şirkət + şəhər eyni olmalıdır (indeksdən), sonra vəzifə və mətn oxşarlığı.
export function similarity(p, j) {
  const tp = normText(p.title);
  const tj = j.title_norm;
  const titleSim = tp === tj ? 1 : Math.max(jaccard(tokens(tp), tokens(tj)), tp.length > 5 && tj.length > 5 && (tp.includes(tj) || tj.includes(tp)) ? 0.85 : 0);
  const hasDesc = (p.description || '').length >= 120 && (j.description || '').length >= 120;
  const descSim = hasDesc ? jaccard(shingles(p.description), shingles(j.description)) : null;
  return { titleSim, descSim };
}

export function isSameJob(p, j) {
  const { titleSim, descSim } = similarity(p, j);
  if (titleSim < 0.6) return false;
  if (descSim === null) return titleSim >= 0.85; // mətn yoxdursa vəzifə adı demək olar ki, eyni olmalıdır
  return titleSim >= 0.85 ? descSim >= 0.25 : descSim >= 0.5;
}

function findJob(p) {
  const cn = companyNorm(p.company || '');
  const ct = cityNorm(p.city || '');
  if (!cn) return null; // şirkəti bilinməyən elanlar birləşdirilmir (səhv birləşmə riski)
  const cands = all(`SELECT * FROM crawl_jobs WHERE company_norm = ? AND city_norm = ?
    AND (status = 'active' OR last_seen_at >= datetime('now','-30 days')) ORDER BY last_seen_at DESC LIMIT 50`, cn, ct);
  return cands.find((j) => isSameJob(p, j)) || null;
}

function createJob(p, aiAllowed) {
  const jobId = id('cj');
  run(`INSERT INTO crawl_jobs (id, title, title_norm, company, company_norm, city, city_norm, description, salary_min, salary_max,
       salary_currency, employment_type, remote, posted_at, valid_through, ai_allowed) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  jobId, p.title, normText(p.title), p.company, companyNorm(p.company || ''), p.city, cityNorm(p.city || ''), p.description,
  p.salaryMin, p.salaryMax, p.salaryCurrency, p.employmentType, p.remote, p.postedAt, p.validThrough, aiAllowed);
  return jobId;
}

// Birləşdirilmiş vakansiyanı onun mənbə elanlarından yenidən hesabla
export function refreshJob(jobId) {
  if (!jobId) return;
  const ps = all("SELECT * FROM crawl_postings WHERE job_id = ? AND status != 'removed' ORDER BY ai_allowed DESC, length(description) DESC", jobId);
  const active = ps.filter((x) => x.status === 'active');
  if (!ps.length) {
    run("UPDATE crawl_jobs SET status = 'archived', archived_at = COALESCE(archived_at, datetime('now')), sources_count = 0 WHERE id = ?", jobId);
    return;
  }
  const best = active[0] || ps[0];
  const lastSeen = ps.map((x) => x.last_seen_at).sort().at(-1);
  const salMin = ps.map((x) => x.salary_min).find((v) => v !== null) ?? null;
  const salMax = ps.map((x) => x.salary_max).find((v) => v !== null) ?? null;
  const cur = ps.map((x) => x.salary_currency).find(Boolean) || null;
  const validThrough = ps.map((x) => x.valid_through).filter(Boolean).sort().at(-1) || null;
  const postedAt = ps.map((x) => x.posted_at).filter(Boolean).sort()[0] || null;
  run(`UPDATE crawl_jobs SET title = ?, description = ?, ai_allowed = ?, salary_min = ?, salary_max = ?, salary_currency = ?,
       employment_type = COALESCE(?, employment_type), remote = ?, posted_at = ?, valid_through = ?, sources_count = ?, last_seen_at = ?,
       status = ?, archived_at = CASE WHEN ? = 'archived' THEN COALESCE(archived_at, datetime('now')) ELSE NULL END WHERE id = ?`,
  best.title, best.description, best.ai_allowed, salMin, salMax, cur, best.employment_type, best.remote, postedAt, validThrough,
  active.length, lastSeen, active.length ? 'active' : 'archived', active.length ? 'active' : 'archived', jobId);
}

export function getPosting(sourceId, externalId) {
  return one('SELECT * FROM crawl_postings WHERE source_id = ? AND external_id = ?', sourceId, String(externalId));
}

export function touchPosting(postingId, lastmod = null) {
  run("UPDATE crawl_postings SET last_seen_at = datetime('now'), list_lastmod = COALESCE(?, list_lastmod) WHERE id = ?", lastmod, postingId);
}

// Yeni və ya dəyişmiş elanı yaz. Nəticə: 'created' | 'updated' | 'unchanged' | 'closed'
export function savePosting(sourceId, p, { aiAllowed = 1, lastmod = null } = {}) {
  return tx(() => {
    const ex = getPosting(sourceId, p.externalId);
    const expired = p.validThrough && new Date(p.validThrough) < new Date();
    const status = !p.active || expired ? 'closed' : 'active';
    if (ex && ex.content_hash === p.hash && ex.status === status) {
      touchPosting(ex.id, lastmod);
      run("UPDATE crawl_postings SET fetched_at = datetime('now') WHERE id = ?", ex.id);
      if (ex.job_id) refreshJob(ex.job_id);
      return 'unchanged';
    }
    let jobId = ex?.job_id || null;
    if (!jobId && status === 'active') {
      const match = findJob(p);
      jobId = match ? match.id : createJob(p, aiAllowed);
    }
    const vals = [p.url, p.originUrl, p.originName, jobId, p.title, p.company, p.city, p.description, p.salaryMin, p.salaryMax,
      p.salaryCurrency, p.employmentType, p.remote, p.postedAt, p.validThrough, lastmod, p.hash, aiAllowed, status,
      status === 'closed' ? (expired ? 'expired' : 'source_inactive') : null];
    if (ex) {
      run(`UPDATE crawl_postings SET url=?, origin_url=?, origin_name=?, job_id=?, title=?, company=?, city=?, description=?, salary_min=?, salary_max=?,
           salary_currency=?, employment_type=?, remote=?, posted_at=?, valid_through=?, list_lastmod=?, content_hash=?, ai_allowed=?, status=?, closed_reason=?,
           last_seen_at=datetime('now'), fetched_at=datetime('now'), closed_at = CASE WHEN ? = 'closed' THEN COALESCE(closed_at, datetime('now')) ELSE NULL END WHERE id = ?`,
      ...vals, status, ex.id);
    } else {
      run(`INSERT INTO crawl_postings (url, origin_url, origin_name, job_id, title, company, city, description, salary_min, salary_max, salary_currency,
           employment_type, remote, posted_at, valid_through, list_lastmod, content_hash, ai_allowed, status, closed_reason, closed_at, source_id, external_id, fetched_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, CASE WHEN ? = 'closed' THEN datetime('now') END, ?, ?, datetime('now'))`,
      ...vals, status, sourceId, p.externalId);
    }
    if (jobId) refreshJob(jobId);
    if (!ex) return status === 'closed' ? 'closed' : 'created';
    return status === 'closed' && ex.status === 'active' ? 'closed' : 'updated';
  });
}

// Əhatədən kənar (məs. başqa ölkə) elanı yadda saxla ki, hər gecə yenidən yüklənməsin
export function markOutOfScope(sourceId, externalId, url, lastmod, reason) {
  run(`INSERT INTO crawl_postings (source_id, external_id, url, title, content_hash, status, closed_reason, list_lastmod, closed_at)
       VALUES (?,?,?,'—','-', 'removed', ?, ?, datetime('now'))
       ON CONFLICT(source_id, external_id) DO UPDATE SET last_seen_at = datetime('now'), list_lastmod = excluded.list_lastmod`,
  sourceId, String(externalId), url, reason, lastmod);
}

export function closePosting(postingId, reason) {
  const p = one('SELECT id, job_id, status FROM crawl_postings WHERE id = ?', postingId);
  if (!p || p.status !== 'active') return false;
  tx(() => {
    run("UPDATE crawl_postings SET status = 'closed', closed_reason = ?, closed_at = datetime('now') WHERE id = ?", reason, postingId);
    refreshJob(p.job_id);
  });
  return true;
}

// Mənbənin silinmə tələbi (410, opt-out): elan və onun mətni tamamilə silinir
export function removePosting(postingId, reason) {
  const p = one('SELECT id, job_id FROM crawl_postings WHERE id = ?', postingId);
  if (!p) return;
  tx(() => {
    run("UPDATE crawl_postings SET status = 'removed', closed_reason = ?, description = NULL, job_id = NULL, closed_at = datetime('now') WHERE id = ?", reason, postingId);
    refreshJob(p.job_id);
  });
}

// Siyahıda uzun müddət görünməyən və müddəti bitmiş elanları bağla
export function closeStale(sourceId, { missingDays, useMissing }) {
  let closed = 0;
  const expired = all("SELECT id FROM crawl_postings WHERE source_id = ? AND status = 'active' AND valid_through IS NOT NULL AND valid_through < ?", sourceId, new Date().toISOString());
  for (const r of expired) if (closePosting(r.id, 'expired')) closed++;
  if (useMissing) {
    const stale = all(`SELECT id FROM crawl_postings WHERE source_id = ? AND status = 'active' AND last_seen_at < datetime('now', ?)`, sourceId, `-${Number(missingDays)} days`);
    for (const r of stale) if (closePosting(r.id, 'missing_from_source')) closed++;
  }
  return closed;
}
