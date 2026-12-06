// Nəzakətli HTTP: aydın User-Agent, hər hosta sürət limiti, robots.txt yoxlaması, şərti sorğu (ETag/Last-Modified),
// 401/403/429/451 cavabında dərhal dayanma (mənbə icazə vermir).
import { config } from '../config.js';
import { one, run } from '../db.js';
import { Robots } from './robots.js';

export const ROBOTS_TOKEN = 'reedupbot';
export function userAgent() {
  const contact = config.crawler.contactUrl || `${config.publicUrl}${config.basePath}/`;
  return `Mozilla/5.0 (compatible; ReedupBot/1.0; +${contact})`;
}

// Mənbə bizi blokladı və ya icazə vermir → connector dayandırılmalıdır
export class BlockedError extends Error {
  constructor(message, { status = null, retryAfterSec = null } = {}) {
    super(message);
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}
// robots.txt bu ünvanı qadağan edir
export class RobotsError extends Error {}
// Konfiqurasiya çatışmır (məs. API açarı) — xəta sayılmır, sadəcə ötürülür
export class ConfigMissingError extends Error {}
// Sorğu limiti bitdi (bu işləmə üçün)
export class BudgetError extends Error {}

const lastHit = new Map(); // host → son sorğu vaxtı (bütün mənbələr üçün ümumi)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_BYTES = 5 * 1024 * 1024;

export class Fetcher {
  constructor({ minDelayMs = config.crawler.minDelayMs, timeoutMs = config.crawler.timeoutMs, maxRequests = Infinity, respectRobots = true, headers = {} } = {}) {
    this.minDelayMs = minDelayMs;
    this.timeoutMs = timeoutMs;
    this.maxRequests = maxRequests;
    this.respectRobots = respectRobots;
    this.headers = headers;
    this.requests = 0;
    this.robotsCache = new Map(); // origin → Robots
  }

  async robots(origin) {
    if (this.robotsCache.has(origin)) return this.robotsCache.get(origin);
    let robots;
    try {
      const r = await this.#raw(`${origin}/robots.txt`, { accept: 'text/plain' });
      if (r.status >= 200 && r.status < 300) robots = new Robots(r.text, { token: ROBOTS_TOKEN });
      else if (r.status === 404 || r.status === 410) robots = new Robots('', { mode: 'allow_all' });
      else { // 401/403/429/5xx — ehtiyatla: bu dəfə heç nə toplanmır, növbəti işləmədə yenidən yoxlanılır
        robots = new Robots('', { mode: 'deny_all' });
        robots.unavailable = `HTTP ${r.status}`;
      }
    } catch (e) {
      robots = new Robots('', { mode: 'deny_all' });
      robots.unavailable = e?.name === 'AbortError' || e?.name === 'TimeoutError' ? 'cavab gecikdi' : 'şəbəkə xətası';
    }
    this.robotsCache.set(origin, robots);
    return robots;
  }

  async #throttle(host, extraDelayMs = 0) {
    const wait = Math.max(this.minDelayMs, extraDelayMs) - (Date.now() - (lastHit.get(host) || 0));
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
  }

  async #raw(url, { accept = '*/*', extraHeaders = {}, delayMs = 0 } = {}) {
    if (this.requests >= this.maxRequests) throw new BudgetError('Bu işləmə üçün sorğu limiti bitdi');
    const u = new URL(url);
    await this.#throttle(u.host, delayMs);
    this.requests++;
    const res = await fetch(url, {
      headers: { 'user-agent': userAgent(), accept, 'accept-language': 'az,en;q=0.8,ru;q=0.6', ...this.headers, ...extraHeaders },
      redirect: 'follow',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    let text = '';
    if (res.status !== 304) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_BYTES) throw new Error(`Cavab çox böyükdür (${buf.length} bayt): ${url}`);
      text = buf.toString('utf8');
    }
    return { status: res.status, text, headers: res.headers, finalUrl: res.url || url };
  }

  // conditional: əvvəlki ETag/Last-Modified ilə soruşur; dəyişməyibsə { notModified: true }
  async get(url, { accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', conditional = false } = {}) {
    const u = new URL(url);
    let delayMs = 0;
    if (this.respectRobots) {
      const robots = await this.robots(u.origin);
      if (!robots.allows(url)) throw new RobotsError(`robots.txt bu ünvanı qadağan edir: ${u.pathname}`);
      delayMs = robots.crawlDelayMs;
    }
    const extraHeaders = {};
    const cached = conditional ? one('SELECT etag, last_modified FROM crawl_http_cache WHERE url = ?', url) : null;
    if (cached?.etag) extraHeaders['if-none-match'] = cached.etag;
    if (cached?.last_modified) extraHeaders['if-modified-since'] = cached.last_modified;

    const r = await this.#raw(url, { accept, extraHeaders, delayMs });
    if ([401, 403, 451].includes(r.status)) throw new BlockedError(`Mənbə girişi rədd etdi (HTTP ${r.status})`, { status: r.status });
    if (r.status === 429) {
      const ra = Number(r.headers.get('retry-after'));
      throw new BlockedError('Mənbə sorğuların çoxluğundan şikayət etdi (HTTP 429)', { status: 429, retryAfterSec: Number.isFinite(ra) && ra > 0 ? ra : null });
    }
    if (r.status >= 500) throw new Error(`Mənbə serverində xəta (HTTP ${r.status})`);
    if (r.status === 304) return { status: 304, notModified: true, text: '', headers: r.headers };
    if (conditional && r.status === 200) {
      run(`INSERT INTO crawl_http_cache (url, etag, last_modified, status, fetched_at) VALUES (?,?,?,?,datetime('now'))
           ON CONFLICT(url) DO UPDATE SET etag=excluded.etag, last_modified=excluded.last_modified, status=excluded.status, fetched_at=excluded.fetched_at`,
        url, r.headers.get('etag'), r.headers.get('last-modified'), r.status);
    }
    return { status: r.status, notModified: false, text: r.text, headers: r.headers, finalUrl: r.finalUrl };
  }

  async json(url, opts = {}) {
    const r = await this.get(url, { accept: 'application/json', ...opts });
    if (r.status >= 400) {
      let body = null;
      try { body = JSON.parse(r.text); } catch { /* json deyil */ }
      const e = new Error(body?.error?.message || `HTTP ${r.status}`);
      e.status = r.status;
      e.body = body;
      throw e;
    }
    return { ...r, data: r.notModified ? null : JSON.parse(r.text) };
  }
}
