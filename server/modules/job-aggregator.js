import crypto from 'node:crypto';
import { config } from '../config.js';
import { all, one, run, id, json } from '../db.js';
import { HttpError } from '../auth.js';
import { crawlerSummary, hideCrawlerDuplicates } from '../crawler/publish.js';

const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_FEED_ITEMS = 500;
const MAX_JOB_AGE_DAYS = 30;
const REQUEST_TIMEOUT_MS = 12000;
const USER_AGENT = 'ReedupAggregator/1.0';

// Qaydalar 2026-12-06 yoxlanıb.
// restricted: sayt avtomatik toplamanı qadağan edir və ya ona qarşı qorunur; yalnız "Yazılı tərəfdaşlıq/icazə" ilə qoşulur.
// unavailable: sayt işləmir (domen yoxdur / SSL xətası) — formda göstərilmir, yeni mənbə kimi əlavə olunmur;
// köhnə qeydlərin adı görünsün deyə kataloqda qalır.
export const SOURCE_CATALOG = Object.freeze([
  { key: 'jobsearch_az', name: 'Jobsearch.az', host: 'jobsearch.az', website: 'https://jobsearch.az/' },
  { key: 'job_az', name: 'Job.az', host: 'job.az', website: 'https://job.az/', unavailable: true },
  { key: 'rabota_az', name: 'Rabota.az', host: 'rabota.az', website: 'https://rabota.az/', unavailable: true },
  { key: 'offer_az', name: 'Offer.az', host: 'offer.az', website: 'https://offer.az/', unavailable: true },
  {
    key: 'ejob_az', name: 'eJob.az', host: 'ejob.az', website: 'https://ejob.az/', restricted: true,
    termsUrl: 'https://ejob.az/privacy/', restrictionNote: 'Məxfilik siyasəti §6 avtomatik məlumat yığımına (parsing) qarşı texniki tədbirlər görüldüyünü bildirir; rəsmi RSS/API yoxdur',
  },
  {
    key: 'busy_az', name: 'Busy.az', host: 'busy.az', website: 'https://busy.az/', restricted: true,
    termsUrl: 'https://busy.az/terms-and-conditions', restrictionNote: 'Qaydalar §4.2(b) bot və skreypinqlə toplamanı, §9.1 yazılı icazəsiz təkrar dərci qadağan edir',
  },
  {
    key: 'boss_az', name: 'Boss.az', host: 'boss.az', website: 'https://boss.az/', restricted: true,
    termsUrl: 'https://boss.az/pages/terms-conditions', restrictionNote: 'İstifadə şərtləri §8.3 avtomatik proqramlarla girişi qadağan edir',
  },
  {
    key: 'hellojob_az', name: 'HelloJob.az', host: 'hellojob.az', website: 'https://www.hellojob.az/', restricted: true,
    termsUrl: 'https://www.hellojob.az/page/qaydalar', restrictionNote: 'Qaydalar məlumatların bot/skript ilə toplanmasını qadağan edir',
  },
]);
const WRITTEN_ONLY = 'Bu saytın şərtləri avtomatik toplamanı qadağan edir — yalnız yazılı tərəfdaşlıq/icazə ilə qoşula bilər';

const DEFAULT_FIELD_MAP = Object.freeze({
  id: 'id',
  title: 'title',
  employer: 'company',
  location: 'location',
  employment_type: 'employment_type',
  description: 'description',
  url: 'url',
  published_at: 'published_at',
  salary_min: 'salary_min',
  salary_max: 'salary_max',
  currency: 'currency',
});

const running = new Set();
const robotsCache = new Map();
let timer = null;

const fail = (status, message, code) => { throw new HttpError(status, message, code); };
const clamp = (n, min, max) => Math.min(max, Math.max(min, Math.round(Number(n) || min)));
const catalogEntry = (key) => SOURCE_CATALOG.find((item) => item.key === key);
const sourceName = (key) => catalogEntry(key)?.name || key;

async function readLimited(response, maxBytes) {
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > maxBytes) throw new Error(`Cavab ${maxBytes} bayt həddini keçir`);
  if (!response.body) throw new Error('Cavabda məzmun yoxdur');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`Cavab ${maxBytes} bayt həddini keçir`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function safeUrl(value, sourceKey, { terms = false } = {}) {
  let url;
  try { url = new URL(String(value || '')); } catch { fail(400, 'HTTPS linki düzgün deyil'); }
  const source = catalogEntry(sourceKey);
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!source || url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || host !== source.host) {
    fail(400, 'Link seçilmiş mənbənin HTTPS domenində olmalıdır');
  }
  if (terms && url.search) fail(400, 'İstifadə şərtləri linkində query parametri ola bilməz');
  if (url.searchParams && [...url.searchParams.keys()].some((key) => /^(key|token|auth|password|secret|access_token)$/i.test(key))) {
    fail(400, 'API açarını URL-də yox, server mühit dəyişənində saxlayın');
  }
  url.hash = '';
  return url.toString();
}

function normalizeFieldMap(value) {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = {};
  for (const [field, fallback] of Object.entries(DEFAULT_FIELD_MAP)) {
    const path = input[field] === undefined ? fallback : String(input[field]).trim();
    if (!/^[\w$.-]{1,120}$/.test(path) || path.split('.').some((part) => ['__proto__', 'constructor', 'prototype'].includes(part))) {
      fail(400, `JSON sahə xəritəsi yanlışdır: ${field}`);
    }
    result[field] = path;
  }
  return result;
}

function validateSourceInput(input = {}) {
  const source = catalogEntry(String(input.source_key || ''));
  if (!source) fail(400, 'Mənbə siyahıdan seçilməlidir');
  if (source.unavailable) fail(400, `${source.name} hazırda işləmir (sayt açılmır) — başqa mənbə seçin`, 'source_unavailable');
  const feedFormat = String(input.feed_format || '');
  if (!['rss', 'atom', 'json'].includes(feedFormat)) fail(400, 'Axın formatı RSS, Atom və ya JSON olmalıdır');
  const feedUrl = safeUrl(input.feed_url, source.key);
  const termsUrl = safeUrl(input.terms_url, source.key, { terms: true });
  const rightsBasis = String(input.rights_basis || '');
  if (!['official_rss', 'official_api', 'written_permission'].includes(rightsBasis)) {
    fail(400, 'İcazə növü seçilməlidir');
  }
  if (source.restricted && rightsBasis !== 'written_permission') fail(400, WRITTEN_ONLY, 'written_permission_required');
  const rightsNote = String(input.rights_note || '').trim().slice(0, 1000);
  if (rightsNote.length < 12 || input.rights_confirmed !== true) {
    fail(400, 'Mənbəni aktivləşdirmək üçün icazə əsasını qeyd edib təsdiqləyin');
  }
  const apiKeyEnv = String(input.api_key_env || '').trim();
  if (apiKeyEnv && !/^(JOB_FEED|AGGREGATOR)_[A-Z0-9_]{2,76}$/.test(apiKeyEnv)) {
    fail(400, 'API açarı üçün env dəyişəninin adı JOB_FEED_ və ya AGGREGATOR_ ilə başlamalıdır');
  }
  if (apiKeyEnv && feedFormat !== 'json') fail(400, 'API açarı yalnız JSON API mənbəsində istifadə olunur');
  const fieldMap = normalizeFieldMap(input.field_map);
  const interval = clamp(input.poll_interval_min, 15, 1440);
  return {
    source,
    feedUrl,
    feedFormat,
    termsUrl,
    rightsBasis,
    rightsNote,
    apiKeyEnv: apiKeyEnv || null,
    fieldMap: JSON.stringify(fieldMap),
    interval,
    enabled: input.enabled === true ? 1 : 0,
  };
}

export function listSourceCatalog() {
  return SOURCE_CATALOG.filter((s) => !s.unavailable).map(({ key, name, website, restricted = false, restrictionNote = null, termsUrl = null }) => (
    { key, name, website, restricted, restriction_note: restrictionNote, terms_url: termsUrl }));
}

export function listSources(companyId) {
  return all(
    `SELECT s.id, s.source_key, s.feed_url, s.feed_format, s.api_key_env, s.field_map, s.terms_url,
            s.rights_basis, s.rights_note, s.rights_confirmed, s.enabled, s.poll_interval_min,
            s.last_attempt_at, s.last_success_at, s.last_error, s.created_at, s.updated_at,
            (SELECT status FROM aggregator_runs r WHERE r.source_id = s.id ORDER BY r.id DESC LIMIT 1) AS last_run_status,
            (SELECT started_at FROM aggregator_runs r WHERE r.source_id = s.id ORDER BY r.id DESC LIMIT 1) AS last_run_at,
            (SELECT COUNT(*) FROM aggregator_job_sources js WHERE js.source_id = s.id) AS linked_jobs
     FROM aggregator_sources s WHERE s.company_id = ? ORDER BY s.created_at DESC`,
    companyId,
  ).map((row) => ({
    ...row,
    name: sourceName(row.source_key),
    rights_confirmed: !!row.rights_confirmed,
    enabled: !!row.enabled,
    field_map: json(row.field_map, {}),
  }));
}

export function listRuns(companyId, limit = 30) {
  return all(
    `SELECT r.id, r.source_id, r.trigger, r.status, r.found_count, r.imported_count, r.updated_count,
            r.skipped_count, r.error, r.started_at, r.finished_at, s.source_key
     FROM aggregator_runs r JOIN aggregator_sources s ON s.id = r.source_id AND s.company_id = r.company_id
     WHERE r.company_id = ? ORDER BY r.id DESC LIMIT ?`,
    companyId,
    clamp(limit, 1, 100),
  ).map((row) => ({ ...row, source_name: sourceName(row.source_key) }));
}

export function listJobs(companyId, { status = 'pending', q = '', limit = 100 } = {}) {
  const allowed = ['pending', 'approved', 'rejected', 'expired', 'removed', 'all'];
  const selectedStatus = allowed.includes(status) ? status : 'pending';
  const query = String(q || '').trim().slice(0, 100);
  const params = [companyId];
  let where = 'j.company_id = ?';
  if (selectedStatus !== 'all') {
    where += ' AND j.status = ?';
    params.push(selectedStatus);
  }
  if (query) {
    where += " AND (lower(j.title) LIKE lower(?) OR lower(coalesce(j.employer,'')) LIKE lower(?) OR lower(coalesce(j.location,'')) LIKE lower(?))";
    params.push(`%${query}%`, `%${query}%`, `%${query}%`);
  }
  params.push(clamp(limit, 1, 200));
  return all(
    `SELECT j.id, j.title, j.employer, j.location, j.employment_type, j.description,
            j.salary_min, j.salary_max, j.currency, j.published_at, j.status, j.created_at, j.updated_at,
            j.origin, j.crawl_job_id, j.ai_allowed, j.source_name AS partner_source_name, j.source_url AS partner_source_url,
            CASE WHEN j.origin = 'partner_api' OR j.crawl_job_id IS NOT NULL THEN j.rights_confirmed ELSE EXISTS (
              SELECT 1 FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
              WHERE js.company_id = j.company_id AND js.job_id = j.id AND s.enabled = 1 AND s.rights_confirmed = 1
            ) END AS rights_confirmed,
            coalesce(j.rights_note, (SELECT s.rights_note FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
              WHERE js.company_id = j.company_id AND js.job_id = j.id ORDER BY js.last_seen_at DESC LIMIT 1)) AS rights_note,
            coalesce(j.terms_url, (SELECT s.terms_url FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
              WHERE js.company_id = j.company_id AND js.job_id = j.id ORDER BY js.last_seen_at DESC LIMIT 1)) AS terms_url,
            (SELECT COUNT(*) FROM aggregator_job_sources js WHERE js.company_id = j.company_id AND js.job_id = j.id) AS source_count,
            (SELECT s.source_key FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
              WHERE js.company_id = j.company_id AND js.job_id = j.id ORDER BY js.last_seen_at DESC LIMIT 1) AS source_key,
            (SELECT js.canonical_url FROM aggregator_job_sources js
              WHERE js.company_id = j.company_id AND js.job_id = j.id ORDER BY js.last_seen_at DESC LIMIT 1) AS source_url
     FROM aggregator_jobs j WHERE ${where} ORDER BY j.updated_at DESC LIMIT ?`,
    ...params,
  ).map((row) => ({
    ...row,
    source_name: row.source_key ? sourceName(row.source_key) : row.partner_source_name,
    source_url: row.source_url || row.partner_source_url,
    rights_confirmed: !!row.rights_confirmed,
    origin: row.crawl_job_id ? 'crawler' : row.origin,
    ai_allowed: !!row.ai_allowed,
    crawl_job_id: undefined,
  }));
}

export function dashboard(companyId) {
  const counts = Object.fromEntries(all(
    'SELECT status, COUNT(*) AS count FROM aggregator_jobs WHERE company_id = ? GROUP BY status',
    companyId,
  ).map(({ status, count }) => [status, count]));
  const publicFeed = publicJobs(companyId, { limit: 100 });
  return {
    catalog: listSourceCatalog(),
    sources: listSources(companyId),
    jobs: listJobs(companyId, { status: 'pending', limit: 100 }),
    approvedJobs: publicFeed.items,
    counts: { pending: counts.pending || 0, approved: publicFeed.total, rejected: counts.rejected || 0, expired: counts.expired || 0 },
    runs: listRuns(companyId, 20),
    crawler: crawlerSummary(companyId),
  };
}

export function saveSource(companyId, userId, input, sourceId = null) {
  const value = validateSourceInput(input);
  if (sourceId) {
    const existing = one('SELECT id FROM aggregator_sources WHERE id = ? AND company_id = ?', sourceId, companyId);
    if (!existing) fail(404, 'Mənbə tapılmadı');
    run(
      `UPDATE aggregator_sources SET feed_url = ?, feed_format = ?, api_key_env = ?, field_map = ?,
       terms_url = ?, rights_basis = ?, rights_note = ?, rights_confirmed = ?, enabled = ?,
       poll_interval_min = ?, last_error = NULL, updated_at = datetime('now')
       WHERE id = ? AND company_id = ?`,
      value.feedUrl, value.feedFormat, value.apiKeyEnv, value.fieldMap, value.termsUrl, value.rightsBasis,
      value.rightsNote, 1, value.enabled, value.interval, sourceId, companyId,
    );
    return listSources(companyId).find((row) => row.id === sourceId);
  }
  if (one('SELECT id FROM aggregator_sources WHERE company_id = ? AND source_key = ?', companyId, value.source.key)) {
    fail(409, 'Bu mənbə artıq əlavə olunub');
  }
  const sourceIdNew = id('src');
  run(
    `INSERT INTO aggregator_sources (id, company_id, source_key, feed_url, feed_format, api_key_env,
      field_map, terms_url, rights_basis, rights_note, rights_confirmed, enabled, poll_interval_min, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
    sourceIdNew, companyId, value.source.key, value.feedUrl, value.feedFormat, value.apiKeyEnv,
    value.fieldMap, value.termsUrl, value.rightsBasis, value.rightsNote, value.enabled, value.interval, userId,
  );
  return listSources(companyId).find((row) => row.id === sourceIdNew);
}

export function disableSource(companyId, sourceId) {
  const result = run(
    "UPDATE aggregator_sources SET enabled = 0, rights_confirmed = 0, updated_at = datetime('now') WHERE id = ? AND company_id = ?",
    sourceId, companyId,
  );
  if (!result.changes) fail(404, 'Mənbə tapılmadı');
  return { ok: true };
}

export function moderateJob(companyId, userId, jobId, status) {
  if (!['approved', 'rejected', 'removed'].includes(status)) fail(400, 'Status təsdiq, imtina və ya lentdən çıxarma olmalıdır');
  const job = one('SELECT id, status, origin, rights_confirmed, crawl_job_id FROM aggregator_jobs WHERE id = ? AND company_id = ?', jobId, companyId);
  if (!job) fail(404, 'Vakansiya tapılmadı');
  if (job.crawl_job_id) {
    if (status === 'approved' && !crawlJobPublishable(job)) fail(409, 'Vakansiya mənbədə bağlanıb və ya mənbə dayandırılıb');
    run(
      "UPDATE aggregator_jobs SET status = ?, moderated_by = ?, moderated_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND company_id = ?",
      status, userId, jobId, companyId,
    );
    return { ok: true, status };
  }
  if (status === 'approved' && job.origin === 'partner_api' && !job.rights_confirmed) {
    fail(409, 'Partnyorun təkrar dərc icazəsi təsdiqlənməyib');
  }
  if (status === 'approved' && job.origin !== 'partner_api' && !one(
    `SELECT 1 FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
     WHERE js.company_id = ? AND js.job_id = ? AND s.enabled = 1 AND s.rights_confirmed = 1
       AND js.last_seen_at >= datetime('now', ?) LIMIT 1`,
    companyId, jobId, `-${MAX_JOB_AGE_DAYS} days`,
  )) fail(409, 'Aktiv və icazəsi təsdiqlənmiş mənbə tapılmadı');
  run(
    "UPDATE aggregator_jobs SET status = ?, moderated_by = ?, moderated_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND company_id = ?",
    status, userId, jobId, companyId,
  );
  return { ok: true, status };
}

// Crawler vakansiyası yalnız aktivdirsə və ən azı bir aktiv mənbəsi işləyirsə dərc oluna bilər
const CRAWL_PUBLISHABLE = `EXISTS (SELECT 1 FROM crawl_jobs c JOIN crawl_postings p ON p.job_id = c.id AND p.status = 'active'
  JOIN crawl_sources cs ON cs.id = p.source_id AND cs.status IN ('active','paused_blocked','paused_error')
  WHERE c.id = j.crawl_job_id AND c.status = 'active')`;
function crawlJobPublishable(job) {
  return !!job.rights_confirmed && !!one(`SELECT 1 FROM aggregator_jobs j WHERE j.id = ? AND ${CRAWL_PUBLISHABLE}`, job.id);
}

// Bir crawler mənbəsindən gələn bütün gözləyən vakansiyaları birdəfəlik təsdiqlə və ya rədd et
export function bulkModerate(companyId, userId, { crawlSource, status } = {}) {
  if (!['approved', 'rejected'].includes(status)) fail(400, 'Status təsdiq və ya imtina olmalıdır');
  const sourceId = String(crawlSource || '');
  if (!one('SELECT id FROM crawl_sources WHERE id = ?', sourceId)) fail(404, 'Crawler mənbəsi tapılmadı');
  const result = run(
    `UPDATE aggregator_jobs AS j SET status = ?, moderated_by = ?, moderated_at = datetime('now'), updated_at = datetime('now')
     WHERE j.company_id = ? AND j.status = 'pending' AND j.crawl_job_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM crawl_postings p WHERE p.job_id = j.crawl_job_id AND p.source_id = ? AND p.status = 'active')
       AND (? = 'rejected' OR (j.rights_confirmed = 1 AND ${CRAWL_PUBLISHABLE}))`,
    status, userId, companyId, sourceId, status,
  );
  return { ok: true, status, changed: Number(result.changes) };
}

export function submitPartnerJob(companyId, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'Vakansiya JSON obyekti olmalıdır');
  if (input.rights_confirmed !== true) fail(400, 'Təkrar dərc icazəsini təsdiqləyin');
  if (typeof input.rights_note !== 'string') fail(400, 'Təkrar dərc icazəsinin əsasını qeyd edin');
  const rightsNote = cleanText(input.rights_note, 1000);
  if (rightsNote.length < 12) fail(400, 'Təkrar dərc icazəsinin əsasını qeyd edin');
  const termsUrl = canonicalUrl(input.terms_url);
  if (!termsUrl) fail(400, 'İcazəni təsdiqləyən HTTPS terms və ya sənəd linki tələb olunur');
  const externalId = cleanText(input.external_id, 300);
  if (!externalId) fail(400, 'Partnyor sistemindəki external_id tələb olunur');
  const job = normalizeFeedItem({ ...input, url: input.source_url });
  if (!job) fail(400, 'title və HTTPS source_url tələb olunur');
  const partnerName = cleanText(input.source_name || input.employer || 'Partnyor API', 200);
  const existing = one(
    `SELECT id, fingerprint, title, employer, location, employment_type, description,
            salary_min, salary_max, currency, published_at, source_url, source_name, terms_url, rights_note, status
     FROM aggregator_jobs WHERE company_id = ? AND external_id = ?`,
    companyId, externalId,
  );
  const duplicate = one(
    'SELECT id FROM aggregator_jobs WHERE company_id = ? AND fingerprint = ? AND external_id IS NOT ? LIMIT 1',
    companyId, job.fingerprint, externalId,
  );
  if (duplicate) fail(409, 'Eyni vakansiya artıq başqa external_id ilə mövcuddur', 'duplicate_job');

  if (existing) {
    const changed = [
      existing.fingerprint !== job.fingerprint,
      existing.title !== job.title,
      existing.employer !== job.employer,
      existing.location !== job.location,
      existing.employment_type !== job.employmentType,
      existing.description !== job.description,
      existing.salary_min !== job.salaryMin,
      existing.salary_max !== job.salaryMax,
      existing.currency !== job.currency,
      existing.published_at !== job.publishedAt,
      existing.source_url !== job.canonicalUrl,
      existing.source_name !== partnerName,
      existing.terms_url !== termsUrl,
      existing.rights_note !== rightsNote,
    ].some(Boolean);
    // Dəyişiklik və ya köhnəlmiş elanın partnyor tərəfindən yenidən göndərilməsi → yenidən moderasiya
    const status = changed || existing.status === 'expired' ? 'pending' : existing.status;
    run(
      `UPDATE aggregator_jobs SET fingerprint = ?, title = ?, employer = ?, location = ?, employment_type = ?,
       description = ?, salary_min = ?, salary_max = ?, currency = ?, published_at = ?, source_url = ?,
       source_name = ?, rights_confirmed = 1, rights_note = ?, terms_url = ?, status = ?,
       moderated_by = CASE WHEN ? = 'pending' THEN NULL ELSE moderated_by END,
       moderated_at = CASE WHEN ? = 'pending' THEN NULL ELSE moderated_at END,
       updated_at = datetime('now') WHERE id = ? AND company_id = ?`,
      job.fingerprint, job.title, job.employer, job.location, job.employmentType, job.description,
      job.salaryMin, job.salaryMax, job.currency, job.publishedAt, job.canonicalUrl,
      partnerName, rightsNote, termsUrl, status, status, status, existing.id, companyId,
    );
    hideCrawlerDuplicates(companyId); // rəsmi elan üstündür — crawler-in eyni elanı lentdən çıxır
    return { id: existing.id, external_id: externalId, status, created: false, changed };
  }

  const jobId = id('job');
  run(
    `INSERT INTO aggregator_jobs (id, company_id, fingerprint, title, employer, location, employment_type,
     description, salary_min, salary_max, currency, published_at, status, origin, source_url, source_name,
     rights_confirmed, rights_note, terms_url, external_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'pending','partner_api',?,?,1,?,?,?)`,
    jobId, companyId, job.fingerprint, job.title, job.employer, job.location, job.employmentType,
    job.description, job.salaryMin, job.salaryMax, job.currency, job.publishedAt,
    job.canonicalUrl, partnerName, rightsNote, termsUrl, externalId,
  );
  hideCrawlerDuplicates(companyId);
  return { id: jobId, external_id: externalId, status: 'pending', created: true };
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, decimal) => {
      const code = Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'");
}

function cleanText(value, limit = 2000) {
  return decodeEntities(String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function xmlTag(block, tag) {
  const name = escapeRegex(tag);
  const match = block.match(new RegExp(`<(?:(?:[\\w.-]+):)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${name}\\s*>`, 'i'));
  return match ? match[1] : '';
}

function xmlLink(block) {
  const tag = block.match(/<(?:[\w.-]+:)?link\b([^>]*)\/?>/i);
  if (tag?.[1]) {
    const href = tag[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (href) return href;
  }
  return xmlTag(block, 'link');
}

export function parseXmlFeed(xml, format = 'rss') {
  if (typeof xml !== 'string' || !/^\s*<\?xml|^\s*<(?:rss|feed|rdf:RDF)\b/i.test(xml)) {
    fail(502, 'Mənbədən etibarlı XML axını alınmadı', 'invalid_feed');
  }
  const blocks = [...xml.matchAll(/<(?:[\w.-]+:)?(item|entry)\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?\1\s*>/gi)]
    .slice(0, MAX_FEED_ITEMS);
  return blocks.map(([, kind, block]) => ({
    id: cleanText(xmlTag(block, kind.toLowerCase() === 'entry' ? 'id' : 'guid'), 300),
    title: cleanText(xmlTag(block, 'title'), 300),
    employer: cleanText(xmlTag(block, 'company') || xmlTag(block, 'employer') || xmlTag(block, 'author') || xmlTag(block, 'source'), 200),
    location: cleanText(xmlTag(block, 'location') || xmlTag(block, 'city'), 200),
    employment_type: cleanText(xmlTag(block, 'employment_type') || xmlTag(block, 'job_type'), 100),
    description: cleanText(xmlTag(block, 'description') || xmlTag(block, 'summary') || xmlTag(block, 'content:encoded') || xmlTag(block, 'content'), 2000),
    url: cleanText(xmlLink(block), 1000),
    published_at: cleanText(xmlTag(block, 'pubDate') || xmlTag(block, 'published') || xmlTag(block, 'updated'), 100),
  }));
}

function nestedValue(value, path) {
  return path.split('.').reduce((result, part) => result && typeof result === 'object' ? result[part] : undefined, value);
}

export function parseJsonFeed(text, fieldMap = DEFAULT_FIELD_MAP) {
  let data;
  try { data = JSON.parse(text); } catch { fail(502, 'Mənbədən etibarlı JSON axını alınmadı', 'invalid_feed'); }
  const items = Array.isArray(data) ? data : data?.jobs || data?.items || data?.data?.jobs || data?.data?.items || data?.data;
  if (!Array.isArray(items)) fail(502, 'JSON axınında vakansiya siyahısı tapılmadı', 'invalid_feed');
  return items.slice(0, MAX_FEED_ITEMS).map((item) => Object.fromEntries(
    Object.entries(fieldMap).map(([field, path]) => [field, nestedValue(item, path)]),
  ));
}

function canonicalUrl(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(token|auth|password|secret|access_token|api_key)$/i.test(key)) return null;
    if (/^(utm_.+|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  return url.toString().slice(0, 1000);
}

export function normalizeFeedItem(item) {
  const title = cleanText(item.title, 300);
  const employer = cleanText(item.employer || item.company, 200) || null;
  const location = cleanText(item.location, 200) || null;
  const url = canonicalUrl(item.url || item.link);
  if (!title || !url) return null;
  const published = Date.parse(item.published_at || item.publishedAt || '');
  const hasSalaryMin = item.salary_min !== null && item.salary_min !== undefined && String(item.salary_min).trim() !== '';
  const hasSalaryMax = item.salary_max !== null && item.salary_max !== undefined && String(item.salary_max).trim() !== '';
  const parsedSalaryMin = hasSalaryMin ? Number(item.salary_min) : null;
  const parsedSalaryMax = hasSalaryMax ? Number(item.salary_max) : null;
  const validSalaryMin = parsedSalaryMin !== null && Number.isFinite(parsedSalaryMin) && parsedSalaryMin >= 0;
  const validSalaryMax = parsedSalaryMax !== null && Number.isFinite(parsedSalaryMax) && parsedSalaryMax >= 0;
  const salaryValid = (validSalaryMin || validSalaryMax)
    && (!validSalaryMin || !validSalaryMax || parsedSalaryMax >= parsedSalaryMin);
  const fingerprint = crypto.createHash('sha256')
    .update([title, employer || '', location || ''].map((v) => v.toLocaleLowerCase('az')).join('|'))
    .digest('hex');
  return {
    externalId: cleanText(item.id || item.guid || url, 300) || url,
    canonicalUrl: url,
    title,
    employer,
    location,
    employmentType: cleanText(item.employment_type || item.type, 100) || null,
    description: cleanText(item.description, 2000) || null,
    salaryMin: salaryValid && validSalaryMin ? parsedSalaryMin : null,
    salaryMax: salaryValid && validSalaryMax ? parsedSalaryMax : null,
    currency: salaryValid ? cleanText(item.currency || 'AZN', 8).toUpperCase() : null,
    publishedAt: Number.isFinite(published) ? new Date(published).toISOString() : null,
    fingerprint,
  };
}

function robotRuleMatches(rule, path) {
  if (!rule) return false;
  const expression = '^' + rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$');
  try { return new RegExp(expression).test(path); } catch { return false; }
}

export function isRobotsPathAllowed(text, requestPath, userAgent = USER_AGENT) {
  const groups = [];
  let group = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, '').trim();
    const colon = clean.indexOf(':');
    if (colon < 0) continue;
    const key = clean.slice(0, colon).trim().toLowerCase();
    const value = clean.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!group || group.rules.length) {
        group = { agents: [], rules: [] };
        groups.push(group);
      }
      group.agents.push(value.toLowerCase());
    } else if (group && (key === 'allow' || key === 'disallow') && value) {
      group.rules.push({ allow: key === 'allow', value });
    }
  }
  const token = userAgent.split('/')[0].toLowerCase();
  const specific = groups.filter((item) => item.agents.includes(token));
  const rules = (specific.length ? specific : groups.filter((item) => item.agents.includes('*')))
    .flatMap((item) => item.rules);
  const matches = rules.filter((rule) => robotRuleMatches(rule.value, requestPath))
    .sort((a, b) => b.value.length - a.value.length || Number(b.allow) - Number(a.allow));
  return !matches[0] || matches[0].allow;
}

async function robotsAllows(source, url) {
  const origin = new URL(url).origin;
  let rules = robotsCache.get(origin);
  if (!rules || rules.expiresAt < Date.now()) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`${origin}/robots.txt`, {
        headers: { 'user-agent': USER_AGENT, accept: 'text/plain' },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (response.status === 404 || response.status === 410) rules = [];
      else if (response.status >= 200 && response.status < 300) {
        const text = (await readLimited(response, 100 * 1024)).toString('utf8');
        rules = text;
      } else {
        throw new Error(`robots.txt HTTP ${response.status}`);
      }
      robotsCache.set(origin, { expiresAt: Date.now() + 60 * 60 * 1000, rules });
    } finally {
      clearTimeout(timeout);
    }
  } else {
    rules = rules.rules;
  }
  const target = new URL(url);
  const path = target.pathname + target.search;
  const policy = Array.isArray(rules) ? '' : rules;
  const allowed = Array.isArray(rules) || isRobotsPathAllowed(policy, path);
  if (!allowed) {
    throw new Error(`robots.txt bu axına girişi qadağan edir: ${sourceName(source.source_key)}`);
  }
}

async function fetchFeed(source) {
  safeUrl(source.feed_url, source.source_key);
  await robotsAllows(source, source.feed_url);
  const headers = {
    'user-agent': USER_AGENT,
    accept: source.feed_format === 'json' ? 'application/json' : 'application/rss+xml, application/atom+xml, application/xml, text/xml',
  };
  if (source.api_key_env) {
    const key = process.env[source.api_key_env];
    if (!key) throw new Error(`Server mühitində ${source.api_key_env} təyin edilməyib`);
    headers.authorization = `Bearer ${key}`;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(source.feed_url, { headers, redirect: 'manual', signal: controller.signal });
    if (response.status >= 300 && response.status < 400) throw new Error('Feed redirect qaytardı; son HTTPS URL-ni daxil edin');
    if (!response.ok) throw new Error(`Feed HTTP ${response.status}`);
    const text = (await readLimited(response, MAX_FEED_BYTES)).toString('utf8');
    if (source.feed_format === 'json') return parseJsonFeed(text, JSON.parse(source.field_map || '{}'));
    return parseXmlFeed(text, source.feed_format);
  } finally {
    clearTimeout(timeout);
  }
}

function upsertFeedItem(companyId, source, item) {
  const job = normalizeFeedItem(item);
  if (!job) return 'skipped';
  const linkByUrl = one(
    `SELECT js.id, js.job_id, js.external_id, js.canonical_url, j.status, j.fingerprint, j.title, j.employer, j.location, j.employment_type,
            j.description, j.salary_min, j.salary_max, j.currency, j.published_at
     FROM aggregator_job_sources js JOIN aggregator_jobs j ON j.id = js.job_id AND j.company_id = js.company_id
     WHERE js.company_id = ? AND js.source_id = ? AND js.canonical_url = ? LIMIT 1`,
    companyId, source.id, job.canonicalUrl,
  );
  const linkByExternalId = job.externalId ? one(
    `SELECT js.id, js.job_id, js.external_id, js.canonical_url, j.status, j.fingerprint, j.title, j.employer, j.location, j.employment_type,
            j.description, j.salary_min, j.salary_max, j.currency, j.published_at
     FROM aggregator_job_sources js JOIN aggregator_jobs j ON j.id = js.job_id AND j.company_id = js.company_id
     WHERE js.company_id = ? AND js.source_id = ? AND js.external_id = ? LIMIT 1`,
    companyId, source.id, job.externalId,
  ) : null;
  const existingLink = linkByUrl || linkByExternalId;
  if (existingLink) {
    const changed = existingLink.title !== job.title || existingLink.employer !== job.employer
      || existingLink.location !== job.location || existingLink.description !== job.description;
    const matchingJob = one('SELECT id FROM aggregator_jobs WHERE company_id = ? AND fingerprint = ?', companyId, job.fingerprint);
    const targetJobId = matchingJob && matchingJob.id !== existingLink.job_id ? matchingJob.id : existingLink.job_id;
    if (targetJobId !== existingLink.job_id) {
      run('UPDATE aggregator_job_sources SET job_id = ?, last_seen_at = datetime(\'now\') WHERE id = ?', targetJobId, existingLink.id);
    } else {
      const nextStatus = existingLink.status === 'expired' ? 'pending' : (existingLink.status === 'approved' && changed ? 'pending' : existingLink.status);
      run(
        `UPDATE aggregator_jobs SET fingerprint = ?, title = ?, employer = ?, location = ?, employment_type = ?,
         description = ?, salary_min = ?, salary_max = ?, currency = ?, published_at = ?,
         status = ?, moderated_by = CASE WHEN ? = 'pending' THEN NULL ELSE moderated_by END,
         moderated_at = CASE WHEN ? = 'pending' THEN NULL ELSE moderated_at END,
         updated_at = datetime('now') WHERE id = ? AND company_id = ?`,
        job.fingerprint, job.title, job.employer, job.location, job.employmentType, job.description,
        job.salaryMin, job.salaryMax, job.currency, job.publishedAt, nextStatus, nextStatus, nextStatus, existingLink.job_id, companyId,
      );
    }
    const externalCollision = job.externalId ? one(
      'SELECT id FROM aggregator_job_sources WHERE source_id = ? AND external_id = ? AND id != ? LIMIT 1',
      source.id, job.externalId, existingLink.id,
    ) : null;
    const urlCollision = one(
      'SELECT id FROM aggregator_job_sources WHERE source_id = ? AND canonical_url = ? AND id != ? LIMIT 1',
      source.id, job.canonicalUrl, existingLink.id,
    );
    run(
      `UPDATE aggregator_job_sources SET external_id = ?, canonical_url = ?, last_seen_at = datetime('now') WHERE id = ?`,
      externalCollision ? existingLink.external_id : job.externalId,
      urlCollision ? existingLink.canonical_url : job.canonicalUrl,
      existingLink.id,
    );
    return 'updated';
  }

  let target = one('SELECT id, status FROM aggregator_jobs WHERE company_id = ? AND fingerprint = ?', companyId, job.fingerprint);
  let imported = false;
  if (!target) {
    const jobId = id('job');
    run(
      `INSERT INTO aggregator_jobs (id, company_id, fingerprint, title, employer, location, employment_type,
       description, salary_min, salary_max, currency, published_at, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'pending')`,
      jobId, companyId, job.fingerprint, job.title, job.employer, job.location, job.employmentType,
      job.description, job.salaryMin, job.salaryMax, job.currency, job.publishedAt,
    );
    target = { id: jobId, status: 'pending' };
    imported = true;
  } else if (target.status === 'expired') {
    run(
      "UPDATE aggregator_jobs SET status = 'pending', moderated_by = NULL, moderated_at = NULL, updated_at = datetime('now') WHERE id = ? AND company_id = ?",
      target.id, companyId,
    );
  }
  run(
    'INSERT INTO aggregator_job_sources (id, company_id, job_id, source_id, external_id, canonical_url) VALUES (?,?,?,?,?,?)',
    id('jsrc'), companyId, target.id, source.id, job.externalId, job.canonicalUrl,
  );
  return imported ? 'imported' : 'updated';
}

function expireStaleJobs(companyId) {
  run(
    `UPDATE aggregator_jobs SET status = 'expired', updated_at = datetime('now')
     WHERE company_id = ? AND status IN ('pending','approved') AND crawl_job_id IS NULL AND (
       -- RSS/API lentindən gələn elan: son MAX_JOB_AGE_DAYS gündə heç bir aktiv mənbədə görünməyibsə
       (origin != 'partner_api' AND NOT EXISTS (
         SELECT 1 FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
         WHERE js.company_id = aggregator_jobs.company_id AND js.job_id = aggregator_jobs.id
           AND s.enabled = 1 AND s.rights_confirmed = 1 AND js.last_seen_at >= datetime('now', ?)
       ))
       -- Partnyorun POST /api/v1/jobs ilə göndərdiyi elan: lent mənbəyi yoxdur, yalnız partnyor uzun müddət yeniləməyibsə
       OR (origin = 'partner_api' AND updated_at < datetime('now', ?))
     )`,
    companyId, `-${MAX_JOB_AGE_DAYS} days`, `-${MAX_JOB_AGE_DAYS} days`,
  );
}

export async function collectSource(companyId, sourceId, trigger = 'manual') {
  const lock = `${companyId}:${sourceId}`;
  if (running.has(lock)) return { skipped: 'Mənbə artıq yoxlanılır' };
  const source = one('SELECT * FROM aggregator_sources WHERE id = ? AND company_id = ?', sourceId, companyId);
  if (!source) fail(404, 'Mənbə tapılmadı');
  if (!source.enabled || !source.rights_confirmed) fail(409, 'Mənbə söndürülüb və ya icazə təsdiqlənməyib');
  if (catalogEntry(source.source_key)?.restricted && source.rights_basis !== 'written_permission') fail(409, WRITTEN_ONLY, 'written_permission_required');
  const runId = id('run');
  run("INSERT INTO aggregator_runs (id, company_id, source_id, trigger, status) VALUES (?,?,?,?,'running')",
    runId, companyId, sourceId, trigger === 'schedule' ? 'schedule' : 'manual');
  run("UPDATE aggregator_sources SET last_attempt_at = datetime('now'), last_error = NULL WHERE id = ? AND company_id = ?", sourceId, companyId);
  running.add(lock);
  const result = { found: 0, imported: 0, updated: 0, skipped: 0 };
  try {
    const items = await fetchFeed(source);
    result.found = items.length;
    for (const item of items) {
      const outcome = upsertFeedItem(companyId, source, item);
      if (outcome === 'imported') result.imported++;
      else if (outcome === 'updated') result.updated++;
      else result.skipped++;
    }
    expireStaleJobs(companyId);
    hideCrawlerDuplicates(companyId);
    run(
      `UPDATE aggregator_runs SET status = 'succeeded', found_count = ?, imported_count = ?, updated_count = ?,
       skipped_count = ?, finished_at = datetime('now') WHERE id = ?`,
      result.found, result.imported, result.updated, result.skipped, runId,
    );
    run("UPDATE aggregator_sources SET last_success_at = datetime('now'), last_error = NULL WHERE id = ? AND company_id = ?", sourceId, companyId);
    return result;
  } catch (error) {
    const message = String(error?.message || 'Mənbə xətası').slice(0, 500);
    run(
      `UPDATE aggregator_runs SET status = 'failed', found_count = ?, imported_count = ?, updated_count = ?,
       skipped_count = ?, error = ?, finished_at = datetime('now') WHERE id = ?`,
      result.found, result.imported, result.updated, result.skipped, message, runId,
    );
    run('UPDATE aggregator_sources SET last_error = ? WHERE id = ? AND company_id = ?', message, sourceId, companyId);
    throw new HttpError(502, 'Mənbə axını alınmadı. Son icra jurnalında səbəb göstərilib.', 'feed_fetch_failed');
  } finally {
    running.delete(lock);
  }
}

export function publicJobs(companyId, { q = '', location = '', employmentType = '', page = 1, limit = 20 } = {}) {
  const currentPage = clamp(page, 1, 10000);
  const pageSize = clamp(limit, 1, 50);
  const freshness = `-${MAX_JOB_AGE_DAYS} days`;
  const params = [companyId, freshness, freshness];
  let where = `j.company_id = ? AND j.status = 'approved' AND (
    EXISTS (
      SELECT 1 FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
      WHERE js.company_id = j.company_id AND js.job_id = j.id AND s.enabled = 1 AND s.rights_confirmed = 1
        AND js.last_seen_at >= datetime('now', ?)
    ) OR (j.origin = 'partner_api' AND j.rights_confirmed = 1 AND j.updated_at >= datetime('now', ?))
    OR (j.crawl_job_id IS NOT NULL AND j.rights_confirmed = 1 AND ${CRAWL_PUBLISHABLE})
  )`;
  const search = String(q || '').trim().slice(0, 100);
  const place = String(location || '').trim().slice(0, 100);
  const type = String(employmentType || '').trim().slice(0, 60);
  if (search) {
    where += " AND (lower(j.title) LIKE lower(?) OR lower(coalesce(j.employer,'')) LIKE lower(?) OR lower(coalesce(j.description,'')) LIKE lower(?))";
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (place) {
    where += " AND lower(coalesce(j.location,'')) LIKE lower(?)";
    params.push(`%${place}%`);
  }
  if (type) {
    where += " AND lower(coalesce(j.employment_type,'')) LIKE lower(?)";
    params.push(`%${type}%`);
  }
  const total = one(`SELECT COUNT(*) AS count FROM aggregator_jobs j WHERE ${where}`, ...params).count;
  const offset = (currentPage - 1) * pageSize;
  const jobs = all(
    `SELECT j.id, j.title, j.employer, j.location, j.employment_type, j.description,
            j.salary_min, j.salary_max, j.currency, j.published_at, j.updated_at,
            coalesce((SELECT js.canonical_url FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
             WHERE js.company_id = j.company_id AND js.job_id = j.id AND s.enabled = 1 AND s.rights_confirmed = 1
               AND js.last_seen_at >= datetime('now', ?)
             ORDER BY js.last_seen_at DESC LIMIT 1), j.source_url) AS source_url,
            j.source_name AS partner_source_name,
            (SELECT s.source_key FROM aggregator_job_sources js JOIN aggregator_sources s ON s.id = js.source_id
             WHERE js.company_id = j.company_id AND js.job_id = j.id AND s.enabled = 1 AND s.rights_confirmed = 1
               AND js.last_seen_at >= datetime('now', ?)
             ORDER BY js.last_seen_at DESC LIMIT 1) AS source_key
     FROM aggregator_jobs j WHERE ${where} ORDER BY coalesce(j.published_at, j.updated_at) DESC, j.id
     LIMIT ? OFFSET ?`,
    freshness, freshness, ...params, pageSize, offset,
  );
  return {
    items: jobs.map((job) => ({
      ...job,
      source_name: job.partner_source_name || sourceName(job.source_key),
      source_key: undefined,
      partner_source_name: undefined,
    })),
    total,
    page: currentPage,
    limit: pageSize,
    pages: Math.ceil(total / pageSize),
  };
}

export async function runScheduledSources() {
  const due = all(
    `SELECT id, company_id FROM aggregator_sources
     WHERE enabled = 1 AND rights_confirmed = 1
       AND (last_attempt_at IS NULL OR last_attempt_at <= datetime('now', '-' || poll_interval_min || ' minutes'))
     ORDER BY coalesce(last_attempt_at, '1970-01-01') ASC LIMIT 20`,
  );
  for (const source of due) {
    try { await collectSource(source.company_id, source.id, 'schedule'); }
    catch (error) { console.error('job aggregator source', source.id, error.message); }
  }
}

export function startScheduler() {
  if (timer || config.env === 'test') return;
  timer = setInterval(() => { void runScheduledSources(); }, Math.max(1, config.aggregator.intervalMin) * 60000);
  timer.unref?.();
  setTimeout(() => { void runScheduledSources(); }, 45000).unref?.();
}
