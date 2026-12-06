// Crawler mühərriki: connector-ları yükləyir, hər mənbəni list → detail → normalize ardıcıllığı ilə işlədir,
// icazə problemi olduqda (robots.txt, şərtlər, 401/403/429, opt-out) mənbəni avtomatik dayandırır.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from '../config.js';
import { one, all, run, json } from '../db.js';
import { Fetcher, BlockedError, RobotsError, ConfigMissingError, BudgetError } from './http.js';
import { makePosting } from './normalize.js';
import { getPosting, touchPosting, savePosting, markOutOfScope, closePosting, removePosting, closeStale } from './store.js';
import { publishCrawlerJobs } from './publish.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCES_DIR = path.join(here, 'sources');

let connectors = null; // id → connector
const extra = new Map(); // proqramla əlavə olunanlar (testlər üçün)
export function registerConnector(c) {
  extra.set(c.id, c);
  connectors = null;
}
// Yeni sayt = sources/ qovluğunda yeni fayl. "_" ilə başlayan fayllar köməkçidir.
export async function loadConnectors({ reload = false } = {}) {
  if (connectors && !reload) return connectors;
  const map = new Map(extra);
  for (const c of extra.values()) syncSource(c);
  for (const f of fs.readdirSync(SOURCES_DIR).filter((x) => x.endsWith('.js') && !x.startsWith('_')).sort()) {
    const mod = await import(pathToFileURL(path.join(SOURCES_DIR, f)).href);
    const c = mod.default;
    if (!c?.id || typeof c.list !== 'function' || typeof c.normalize !== 'function') {
      console.error(`crawler: ${f} düzgün connector deyil (id, list, normalize lazımdır)`);
      continue;
    }
    map.set(c.id, c);
    syncSource(c);
  }
  connectors = map;
  return map;
}

function hostOf(c) {
  try { return new URL(c.homepage).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}
const isOptedOut = (c) => config.crawler.optOutDomains.some((d) => hostOf(c) === d || hostOf(c).endsWith('.' + d));

// Mənbənin bazadakı vəziyyətini connector-un şərtlər (ToS) qeydinə uyğunlaşdır
function syncSource(c) {
  run('INSERT OR IGNORE INTO crawl_sources (id, name) VALUES (?, ?)', c.id, c.name || c.id);
  const s = one('SELECT * FROM crawl_sources WHERE id = ?', c.id);
  if (isOptedOut(c) && s.status !== 'opt_out') {
    setStatus(c.id, 'opt_out', 'Sayt sahibi imtina edib (CRAWLER_OPTOUT_DOMAINS)');
  } else if (c.tos?.allowed === false && !['paused_tos', 'opt_out', 'disabled'].includes(s.status)) {
    setStatus(c.id, 'paused_tos', c.tos.note || 'Saytın istifadə şərtləri avtomatik toplamağa icazə vermir');
  } else if (c.tos?.allowed !== false && s.status === 'paused_tos') {
    setStatus(c.id, 'active', null); // yazılı icazə alınıb, connector faylında tos.allowed = true edilib
  }
  run("UPDATE crawl_sources SET name = ?, ai_allowed = CASE WHEN ? THEN 0 ELSE ai_allowed END, updated_at = datetime('now') WHERE id = ?", c.name || c.id, c.aiAllowed === false ? 1 : 0, c.id);
}

export function setStatus(sourceId, status, reason, pausedUntil = null) {
  // Sayt sahibi imtina edib: bu mənbədən toplanan bütün elanlar və onların mətni silinir
  if (status === 'opt_out') {
    for (const p of all("SELECT id FROM crawl_postings WHERE source_id = ? AND status != 'removed'", sourceId)) removePosting(p.id, 'opt_out');
  }
  run("UPDATE crawl_sources SET status = ?, status_reason = ?, paused_until = ?, updated_at = datetime('now') WHERE id = ?", status, reason, pausedUntil, sourceId);
}

const retryLater = () => new Date(Date.now() + 20 * 3600 * 1000).toISOString(); // növbəti gündəlik işləmədə yenidən sına

function canRun(s) {
  if (s.status === 'active') return { ok: true };
  // Müvəqqəti dayandırma (429, robots.txt, ardıcıl xətalar) vaxtı keçibsə yenidən sına
  if (['paused_blocked', 'paused_robots', 'paused_error'].includes(s.status) && s.paused_until && new Date(s.paused_until) <= new Date()) {
    return { ok: true, resume: true };
  }
  return { ok: false, reason: `${s.status}: ${s.status_reason || ''}`.trim() };
}

const running = new Set();

// Birləşdirilmiş vakansiyaları aqreqatorun moderasiya növbəsinə ötür (xəta crawler işləməsini pozmasın)
export async function publishNow() {
  try { return publishCrawlerJobs(await loadConnectors()); } catch (e) {
    console.error('[crawler] aqreqatora ötürmə xətası', e.message);
    return { error: e.message };
  }
}

export async function runSource(sourceId, { trigger = 'manual', maxDetails = config.crawler.maxDetailsPerRun, publish = true } = {}) {
  const map = await loadConnectors();
  const c = map.get(sourceId);
  if (!c) throw new Error(`Connector tapılmadı: ${sourceId}`);
  syncSource(c);
  const s = one('SELECT * FROM crawl_sources WHERE id = ?', sourceId);
  const gate = canRun(s);
  if (!gate.ok) {
    run("INSERT INTO crawl_runs (source_id, trigger, status, note, finished_at) VALUES (?, ?, 'skipped', ?, datetime('now'))", sourceId, trigger, gate.reason);
    return { status: 'skipped', note: gate.reason };
  }
  if (running.has(sourceId)) return { status: 'skipped', note: 'Artıq işləyir' };
  running.add(sourceId);
  if (gate.resume) setStatus(sourceId, 'active', null);

  const runId = Number(run("INSERT INTO crawl_runs (source_id, trigger) VALUES (?, ?)", sourceId, trigger).lastInsertRowid);
  const stats = { listed: 0, fetched: 0, created: 0, updated: 0, closed: 0 };
  const state = json(s.state, {});
  const fetcher = new Fetcher({
    minDelayMs: Math.max(config.crawler.minDelayMs, c.minDelayMs || 0),
    maxRequests: c.maxRequests ? c.maxRequests() : Infinity,
    respectRobots: c.respectRobots !== false,
    headers: c.headers ? c.headers() : {},
  });
  let aiAllowed = c.aiAllowed === false ? 0 : 1;
  let status = 'ok';
  let note = null;
  const ctx = { fetcher, state, config, log: (...a) => console.log(`[crawler:${sourceId}]`, ...a) };

  try {
    if (c.respectRobots !== false) {
      const robots = await fetcher.robots(new URL(c.homepage).origin);
      // robots.txt açılmadı (şəbəkə, 5xx): müvəqqəti xətadır — mənbə həmişəlik dayandırılmır
      if (robots.unavailable) throw new Error(`robots.txt açılmadı (${robots.unavailable}) — növbəti işləmədə yenidən yoxlanılacaq`);
      if (robots.mode === 'deny_all' || !robots.allows(c.homepage)) throw new RobotsError('robots.txt saytı botlara bağlayıb');
      if (!robots.aiAllowed) aiAllowed = 0; // Content-Signal: ai-train=no
    }
    run('UPDATE crawl_sources SET ai_allowed = ? WHERE id = ?', aiAllowed, sourceId);

    const { items, complete } = await c.list(ctx);
    stats.listed = items.length;
    let budget = maxDetails;
    for (const item of items) {
      const ex = getPosting(sourceId, item.externalId);
      // Dəyişməyib, əhatədən kənardır və ya silinməsi tələb olunub — yenidən yükləmə
      if (ex && ((item.lastmod && ex.list_lastmod === item.lastmod) || (ex.status === 'removed' && (!item.lastmod || ex.closed_reason === 'removal_request')))) {
        touchPosting(ex.id);
        continue;
      }
      // lastmod verməyən saytlar: aktiv elan son refreshDays gündə yüklənibsə, yenidən yükləmə
      if (ex && !item.lastmod && c.refreshDays && ex.status === 'active' && ex.fetched_at
        && Date.now() - new Date(ex.fetched_at.replace(' ', 'T') + 'Z').getTime() < c.refreshDays * 86400000) {
        touchPosting(ex.id);
        continue;
      }
      if (budget <= 0) { if (ex) touchPosting(ex.id); status = 'partial'; continue; }
      budget--;
      let raw;
      try {
        raw = c.detail ? await c.detail(ctx, item, { conditional: !!ex }) : item.raw;
      } catch (e) {
        if (e instanceof RobotsError) { if (ex) touchPosting(ex.id); continue; } // bu səhifə qadağandır — keç
        throw e;
      }
      stats.fetched++;
      if (raw === undefined || raw?.notModified) { if (ex) touchPosting(ex.id, item.lastmod); continue; }
      if (raw?.gone) { // 404/410 — elan silinib
        if (ex) {
          if (raw.removeRequested) removePosting(ex.id, 'removal_request');
          else if (closePosting(ex.id, 'gone')) stats.closed++;
        }
        continue;
      }
      const n = c.normalize(raw, item);
      if (!n || n.skip) { markOutOfScope(sourceId, item.externalId, item.url, item.lastmod, n?.skip || 'parse_failed'); continue; }
      const p = makePosting({ externalId: item.externalId, url: item.url, ...n });
      if (!p.title) { markOutOfScope(sourceId, item.externalId, item.url, item.lastmod, 'no_title'); continue; }
      const r = savePosting(sourceId, p, { aiAllowed, lastmod: item.lastmod || null });
      if (r === 'created') stats.created++;
      else if (r === 'updated') stats.updated++;
      else if (r === 'closed') stats.closed++;
    }
    if (c.afterRun) await c.afterRun(ctx, { complete: complete && status === 'ok' });
    stats.closed += closeStale(sourceId, { missingDays: config.crawler.missingDays, useMissing: !!complete && status === 'ok' && c.closesByMissing !== false });
    run("UPDATE crawl_sources SET last_ok_at = datetime('now'), last_error = NULL, consecutive_errors = 0 WHERE id = ?", sourceId);
  } catch (e) {
    if (e instanceof BlockedError) {
      status = 'stopped';
      note = e.message;
      const until = e.status === 429 ? new Date(Date.now() + (e.retryAfterSec || 24 * 3600) * 1000).toISOString() : null;
      setStatus(sourceId, 'paused_blocked', e.message, until);
    } else if (e instanceof RobotsError) {
      status = 'stopped';
      note = e.message;
      setStatus(sourceId, 'paused_robots', e.message, retryLater()); // sayt robots.txt-ni dəyişsə, ertəsi gün özü bərpa olunur
    } else if (e instanceof ConfigMissingError) {
      status = 'skipped';
      note = e.message;
    } else if (e instanceof BudgetError) {
      status = 'partial';
      note = e.message;
    } else {
      status = 'error';
      note = String(e?.message || e).slice(0, 500);
      const errs = (s.consecutive_errors || 0) + 1;
      run('UPDATE crawl_sources SET last_error = ?, consecutive_errors = ? WHERE id = ?', note, errs, sourceId);
      if (errs >= config.crawler.maxConsecutiveErrors) setStatus(sourceId, 'paused_error', `Ardıcıl ${errs} uğursuz işləmə: ${note}`, retryLater());
      ctx.log('xəta:', note);
    }
  } finally {
    run(`UPDATE crawl_runs SET finished_at = datetime('now'), status = ?, listed = ?, fetched = ?, created = ?, updated = ?, closed = ?, requests = ?, note = ? WHERE id = ?`,
      status, stats.listed, stats.fetched, stats.created, stats.updated, stats.closed, fetcher.requests, note, runId);
    run("UPDATE crawl_sources SET last_run_at = datetime('now'), state = ? WHERE id = ?", JSON.stringify(state), sourceId);
    running.delete(sourceId);
  }
  const published = publish ? await publishNow() : undefined;
  return { status, note, ...stats, requests: fetcher.requests, published };
}

let allRunning = false;
// Bütün aktiv mənbələr ardıcıl işlədilir (paralel deyil — hostinq və mənbələr üçün yük az olsun)
export async function runAll({ trigger = 'schedule' } = {}) {
  if (allRunning) return { status: 'skipped', note: 'Artıq işləyir' };
  allRunning = true;
  const results = {};
  try {
    const map = await loadConnectors();
    for (const id of map.keys()) {
      try { results[id] = await runSource(id, { trigger, publish: false }); } catch (e) { results[id] = { status: 'error', note: e.message }; }
    }
    results._published = await publishNow();
  } finally {
    allRunning = false;
  }
  return results;
}

export async function listSources() {
  const map = await loadConnectors();
  return all('SELECT * FROM crawl_sources ORDER BY id').map((s) => {
    const c = map.get(s.id);
    return {
      ...s, state: undefined, installed: !!c, homepage: c?.homepage || null, tos: c?.tos || null,
      postings_active: one("SELECT COUNT(*) n FROM crawl_postings WHERE source_id = ? AND status = 'active'", s.id).n,
      last_run: one('SELECT * FROM crawl_runs WHERE source_id = ? ORDER BY id DESC LIMIT 1', s.id) || null,
    };
  });
}

// ---------- Gündəlik planlayıcı ----------
const bakuNow = () => new Date(Date.now() + 4 * 3600 * 1000); // Bakı UTC+4 (yay vaxtı yoxdur)
const bakuToday = () => bakuNow().toISOString().slice(0, 10);
let timer = null;
// Bütün mənbələrin işləməsi ~15-25 dəqiqə çəkir. Proses ortada dayanarsa (deploy, restart) kilid bu müddətdən sonra açılır.
const LOCK_MINUTES = 60;
// Əl ilə "İndi topla" ən tez bu qədər dəqiqədən bir (mənbə saytlarına yük olmasın)
export const MANUAL_COOLDOWN_MIN = 30;

// Bazadakı kilid: cron skripti ilə veb prosesi eyni anda işləmir
function takeLock() {
  const until = new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString();
  return run(`INSERT INTO crawl_meta (key, value) VALUES ('lock', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE crawl_meta.value < ?`, until, new Date().toISOString()).changes > 0;
}
const releaseLock = () => run("DELETE FROM crawl_meta WHERE key = 'lock'");
const setMeta = (key, value) => run('INSERT INTO crawl_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
const getMeta = (key) => one('SELECT value FROM crawl_meta WHERE key = ?', key)?.value || null;

export function isRunning() {
  if (allRunning) return true;
  const lock = getMeta('lock');
  return !!lock && lock > new Date().toISOString();
}

// Gündəlik işləmə: bu gün artıq tam işləyibsə və ya başqa proses hazırda işlədirsə, ötürülür.
// "last_daily" yalnız işləmə bitəndə yazılır: proses ortada dayanarsa, həmin gün yenidən cəhd olunur.
export async function runDaily({ force = false } = {}) {
  const today = bakuToday();
  if (!force && getMeta('last_daily') === today) return { status: 'skipped', note: 'Bu gün artıq işləyib' };
  if (!takeLock()) return { status: 'skipped', note: 'Başqa proses işlədir' };
  try {
    const r = await runAll({ trigger: 'schedule' });
    setMeta('last_daily', today);
    return r;
  } finally {
    releaseLock();
  }
}

// Panel üçün "İndi topla": arxa planda bütün aktiv mənbələri işlədir
export function startManualRun() {
  if (!config.crawler.enabled) return { started: false, reason: 'Toplayıcı serverdə söndürülüb (CRAWLER_ENABLED)' };
  const last = getMeta('last_manual');
  if (last && Date.now() - new Date(last).getTime() < MANUAL_COOLDOWN_MIN * 60 * 1000) {
    const wait = Math.ceil((new Date(last).getTime() + MANUAL_COOLDOWN_MIN * 60 * 1000 - Date.now()) / 60000);
    return { started: false, reason: `Toplama bu yaxınlarda başladılıb. ${wait} dəqiqə sonra yenidən cəhd edin.` };
  }
  if (allRunning || !takeLock()) return { started: false, reason: 'Toplama artıq gedir' };
  setMeta('last_manual', new Date().toISOString());
  runAll({ trigger: 'manual' })
    .then((r) => console.log('[crawler] əl ilə işləmə bitdi', JSON.stringify(r)))
    .catch((e) => console.error('[crawler] əl ilə işləmə xətası', e.message))
    .finally(releaseLock);
  return { started: true };
}

// Daimi işləyən serverdə (Railway, VPS) daxili taymer. cPanel/LiteSpeed boş qalan prosesi dayandırdığı üçün
// orada cron ilə `npm run crawl` istifadə olunur (README).
// Təyin olunmuş saat keçibsə və bu gün hələ işləməyibsə (məs. server o saatda yenidən başladı), dərhal işləyir.
export function startCrawlerScheduler() {
  if (timer || !config.crawler.enabled || config.env === 'test') return;
  const tick = async () => {
    if (bakuNow().getUTCHours() < config.crawler.hourBaku) return;
    try {
      const r = await runDaily();
      if (r.status !== 'skipped') console.log('[crawler] gündəlik işləmə bitdi', JSON.stringify(r));
    } catch (e) { console.error('[crawler] gündəlik işləmə xətası', e.message); }
  };
  timer = setInterval(tick, 10 * 60 * 1000);
  timer.unref?.();
  setTimeout(tick, 60 * 1000).unref?.();
  // Açılışda artıq toplanmış vakansiyaları aqreqatora ötür (məs. CRAWLER_COMPANY_ID sonradan təyin edilibsə).
  // Şəbəkə sorğusu yoxdur — yalnız bazadan bazaya.
  setTimeout(async () => {
    const r = await publishNow();
    if (r && !r.skipped) console.log('[crawler] aqreqatora ötürüldü', JSON.stringify(r));
    else if (r?.skipped) console.log('[crawler] aqreqatora ötürülmədi:', r.skipped);
  }, 20 * 1000).unref?.();
}
