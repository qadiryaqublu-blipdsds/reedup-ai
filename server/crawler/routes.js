// Crawler idarəetmə və oxuma API-si. Giriş: "x-crawler-key" başlığı = CRAWLER_ADMIN_KEY (yalnız serverdə).
import crypto from 'node:crypto';
import express from 'express';
import { config } from '../config.js';
import { one, all } from '../db.js';
import { HttpError } from '../auth.js';
import { cityNorm } from './normalize.js';
import { loadConnectors, listSources, runSource, runAll, setStatus, publishNow } from './engine.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function requireCrawlerKey(req, _res, next) {
  const key = config.crawler.adminKey;
  if (!key || key.length < 24) return next(new HttpError(503, 'Crawler idarəetməsi bağlıdır (CRAWLER_ADMIN_KEY təyin edilməyib)'));
  const got = Buffer.from(String(req.get('x-crawler-key') || ''));
  const want = Buffer.from(key);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return next(new HttpError(401, 'Crawler açarı yanlışdır'));
  next();
}

function jobWithSources(j) {
  return {
    ...j,
    sources: all(`SELECT source_id, url, origin_url, origin_name, status, first_seen_at, last_seen_at FROM crawl_postings
                  WHERE job_id = ? AND status != 'removed' ORDER BY first_seen_at`, j.id),
  };
}

export function mountCrawler(r) {
  const c = express.Router();
  c.use(requireCrawlerKey);

  c.get('/sources', wrap(async (_req, res) => res.json({ enabled: config.crawler.enabled, hourBaku: config.crawler.hourBaku, sources: await listSources() })));

  c.get('/runs', (req, res) => {
    const limit = Math.min(200, Number(req.query.limit) || 50);
    const rows = req.query.source
      ? all('SELECT * FROM crawl_runs WHERE source_id = ? ORDER BY id DESC LIMIT ?', String(req.query.source), limit)
      : all('SELECT * FROM crawl_runs ORDER BY id DESC LIMIT ?', limit);
    res.json({ runs: rows });
  });

  // Əl ilə işə salma: cavab dərhal qayıdır, işləmə arxa planda davam edir
  c.post('/sources/:id/run', wrap(async (req, res) => {
    const map = await loadConnectors();
    if (!map.has(req.params.id)) throw new HttpError(404, 'Mənbə tapılmadı');
    runSource(req.params.id, { trigger: 'manual' }).catch((e) => console.error('[crawler]', e.message));
    res.status(202).json({ ok: true, note: 'İşləmə başladı — nəticə /crawler/runs-da' });
  }));
  c.post('/run-all', (_req, res) => {
    runAll({ trigger: 'manual' }).catch((e) => console.error('[crawler]', e.message));
    res.status(202).json({ ok: true });
  });

  // Dayandırma / yenidən aktivləşdirmə. Şərtləri qadağan edən mənbə buradan açıla bilməz.
  c.post('/sources/:id/status', wrap(async (req, res) => {
    const map = await loadConnectors();
    const conn = map.get(req.params.id);
    if (!conn) throw new HttpError(404, 'Mənbə tapılmadı');
    const { status, reason } = req.body || {};
    if (!['active', 'disabled', 'opt_out'].includes(status)) throw new HttpError(400, 'status: active | disabled | opt_out');
    if (status === 'active' && conn.tos?.allowed === false) {
      throw new HttpError(409, 'Bu saytın şərtləri avtomatik toplamağı qadağan edir. Yazılı icazə alındıqdan sonra connector faylında tos.allowed dəyişdirilməlidir.');
    }
    setStatus(conn.id, status, reason ? String(reason).slice(0, 300) : null);
    if (status === 'opt_out') await publishNow(); // silinən elanlar dərhal lentdən çıxsın
    res.json({ ok: true });
  }));

  c.get('/jobs', (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const size = Math.min(100, Math.max(1, Number(req.query.size) || 20));
    const where = ['status = ?'];
    const params = [req.query.status === 'archived' ? 'archived' : 'active'];
    if (req.query.q) { where.push('(title LIKE ? OR company LIKE ?)'); params.push(`%${req.query.q}%`, `%${req.query.q}%`); }
    if (req.query.city) { where.push('city_norm = ?'); params.push(cityNorm(String(req.query.city))); }
    if (req.query.ai === '1') where.push('ai_allowed = 1');
    const total = one(`SELECT COUNT(*) n FROM crawl_jobs WHERE ${where.join(' AND ')}`, ...params).n;
    const rows = all(`SELECT * FROM crawl_jobs WHERE ${where.join(' AND ')} ORDER BY COALESCE(posted_at, first_seen_at) DESC LIMIT ? OFFSET ?`, ...params, size, (page - 1) * size);
    res.json({ total, page, size, jobs: rows.map(jobWithSources) });
  });

  c.get('/jobs/:id', (req, res) => {
    const j = one('SELECT * FROM crawl_jobs WHERE id = ?', req.params.id);
    if (!j) throw new HttpError(404, 'Vakansiya tapılmadı');
    res.json(jobWithSources(j));
  });

  c.get('/stats', (_req, res) => res.json({
    jobs_active: one("SELECT COUNT(*) n FROM crawl_jobs WHERE status = 'active'").n,
    jobs_archived: one("SELECT COUNT(*) n FROM crawl_jobs WHERE status = 'archived'").n,
    merged_jobs: one("SELECT COUNT(*) n FROM crawl_jobs WHERE sources_count > 1").n,
    postings_by_source: all("SELECT source_id, status, COUNT(*) n FROM crawl_postings GROUP BY source_id, status"),
  }));

  r.use('/crawler', c);
}
