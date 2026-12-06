// Vacancy Crawler testləri: saxta (lokal) vakansiya saytları və saxta Softon API ilə — real saytlara sorğu getmir.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reedup-crawler-test-'));
Object.assign(process.env, { NODE_ENV: 'test', DATA_DIR: dataDir, CRAWLER_MIN_DELAY_MS: '0', SOFTON_API_KEY: 'test-key', SOFTON_MAX_REQUESTS_PER_RUN: '3' });

const site = { robots: {}, sitemap: {}, pages: {}, status: {} }; // ad → məzmun
const hits = [];
let softonPages = {};

function jobPage({ title, company, city, country = 'AZ', desc, valid = '2099-01-01' }) {
  const ld = { '@context': 'https://schema.org', '@type': 'JobPosting', title, description: desc, datePosted: '2026-12-01',
    validThrough: valid, hiringOrganization: { '@type': 'Organization', name: company },
    jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: city, addressCountry: country } },
    baseSalary: { '@type': 'MonetaryAmount', currency: 'AZN', value: { '@type': 'QuantitativeValue', minValue: 1000, maxValue: 1500 } } };
  return `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body>${title}</body></html>`;
}
const sitemapXml = (urls) => `<?xml version="1.0"?><urlset>${urls.map(([u, lm]) => `<url><loc>${u}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ''}</url>`).join('')}</urlset>`;

const LONG = 'Bankın kredit departamentinə təcrübəli kredit mütəxəssisi axtarılır. Vəzifə öhdəlikləri: müştərilərlə görüş, kredit sənədlərinin hazırlanması, risklərin qiymətləndirilməsi, hesabatların hazırlanması. Tələblər: ali təhsil, ən azı 2 il təcrübə.';

const servers = [];
const bases = {};
// Hər saxta sayt ayrıca portda (robots.txt hər origin üçün ayrıdır)
async function startSite(siteName) {
  const srv = http.createServer((req, res) => {
    const p = req.url;
    hits.push('/' + siteName + p);
    if (siteName === 'softon') {
      assert.equal(req.headers.authorization, 'Bearer test-key');
      const u = new URL(req.url, 'http://x');
      const page = softonPages[u.searchParams.get('cursor') || 'first'];
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(page));
    }
    const s = site.status[siteName];
    if (s) { res.writeHead(s); return res.end(); }
    if (p === '/robots.txt') {
      if (site.robots[siteName] === undefined) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(site.robots[siteName]);
    }
    if (p === '/sitemap.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return res.end(site.sitemap[siteName]); }
    const page = site.pages[`${siteName}${p}`];
    if (page === undefined) { res.writeHead(404); return res.end(); }
    if (typeof page === 'number') { res.writeHead(page); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html', etag: `"${page.length}"` });
    res.end(page);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  servers.push(srv);
  bases[siteName] = 'http://127.0.0.1:' + srv.address().port;
  return bases[siteName];
}
before(async () => {
  for (const n of ['a', 'b', 'c', 'd', 'e', 'softon']) await startSite(n);
  process.env.SOFTON_BASE_URL = bases.softon;
});
after(() => {
  servers.forEach((s) => s.close());
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* Windows: DB faylı hələ açıqdır */ }
});

async function mods() {
  const engine = await import('../server/crawler/engine.js');
  const { sitemapJsonLdConnector } = await import('../server/crawler/sources/_sitemap-jsonld.js');
  const db = await import('../server/db.js');
  return { engine, sitemapJsonLdConnector, db };
}
function fakeConnector(sitemapJsonLdConnector, name, extra = {}) {
  return sitemapJsonLdConnector({
    id: `t_${name}`, name, homepage: `${bases[name]}/`, sitemaps: [`${bases[name]}/sitemap.xml`],
    urlPattern: /\/job\/(\d+)$/, country: 'AZ', tos: { allowed: true }, ...extra,
  });
}

test('robots.txt: ən uzun qayda qalib gəlir, Content-Signal oxunur', async () => {
  const { Robots } = await import('../server/crawler/robots.js');
  const r = new Robots('User-agent: *\nDisallow: /*?*\nAllow: /vacancies?page=\nDisallow: /admin\nContent-Signal: search=yes,ai-train=no\n\nUser-agent: GPTBot\nDisallow: /');
  assert.equal(r.allows('https://x.az/vacancies/1'), true);
  assert.equal(r.allows('https://x.az/vacancies?page=2'), true);
  assert.equal(r.allows('https://x.az/vacancies?q=a'), false);
  assert.equal(r.allows('https://x.az/admin/x'), false);
  assert.equal(r.aiAllowed, false);
  const named = new Robots('User-agent: *\nAllow: /\n\nUser-agent: ReedupBot\nDisallow: /');
  assert.equal(named.allows('https://x.az/a'), false);
  assert.equal(new Robots('User-agent: *\nDisallow:').allows('https://x.az/a'), true);
});

test('şəxsi əlaqə məlumatları silinir', async () => {
  const { stripContacts, companyNorm, cityNorm } = await import('../server/crawler/normalize.js');
  const t = stripContacts('CV-ni hr@bank.az ünvanına göndərin və ya +994 50 123 45 67, 055-123-45-67 nömrəsinə zəng edin. wa.me/994501234567');
  assert.ok(!/@|123|994/.test(t), t);
  assert.equal(companyNorm('"Kapital Bank" ASC'), companyNorm('Kapital Bank'));
  assert.equal(cityNorm('Bakı'), cityNorm('Baku'));
});

test('list → detail → normalize, dublikat birləşdirmə, arxivləmə', async () => {
  const { engine, sitemapJsonLdConnector, db } = await mods();
  site.robots.a = 'User-agent: *\nAllow: /';
  site.sitemap.a = sitemapXml([[`${bases.a}/job/1`, '2026-12-01'], [`${bases.a}/job/2`, '2026-12-01'], [`${bases.a}/job/3`, null], [`${bases.a}/job/9`, null]]);
  site.pages['a/job/1'] = jobPage({ title: 'Kredit mütəxəssisi', company: 'Kapital Bank ASC', city: 'Bakı', desc: `<p>${LONG}</p><p>Əlaqə: 050 123 45 67</p>` });
  site.pages['a/job/2'] = jobPage({ title: 'Mühasib', company: 'Azersun', city: 'Bakı', desc: 'Mühasibat uçotu' });
  site.pages['a/job/3'] = jobPage({ title: 'Kuryer', company: 'Wolt', city: 'Gəncə', desc: 'Çatdırılma' });
  site.pages['a/job/9'] = jobPage({ title: 'Uzbek job', company: 'X', city: 'Tashkent', country: 'UZ', desc: 'x' });
  site.robots.b = 'User-agent: *\nAllow: /';
  site.sitemap.b = sitemapXml([[`${bases.b}/job/77`, null]]);
  site.pages['b/job/77'] = jobPage({ title: 'Kredit Mütəxəssisi', company: 'Kapital Bank', city: 'Baku', desc: `${LONG} Müraciət: jobs@kapitalbank.az` });

  engine.registerConnector(fakeConnector(sitemapJsonLdConnector, 'a'));
  engine.registerConnector(fakeConnector(sitemapJsonLdConnector, 'b'));
  const ra = await engine.runSource('t_a');
  assert.equal(ra.status, 'ok', ra.note);
  assert.equal(ra.created, 3);
  const rb = await engine.runSource('t_b');
  assert.equal(rb.created, 1);

  const merged = db.all("SELECT * FROM crawl_jobs WHERE status = 'active' ORDER BY title");
  assert.equal(merged.length, 3, 'Kapital Bank elanı iki mənbədən bir vakansiya olmalıdır');
  const kb = merged.find((j) => j.company_norm === 'kapital bank');
  assert.equal(kb.sources_count, 2);
  assert.equal(db.all('SELECT * FROM crawl_postings WHERE job_id = ?', kb.id).length, 2, 'hər iki mənbə linki saxlanılır');
  assert.ok(!/050 123|@/.test(kb.description), 'telefon və e-poçt saxlanılmır');
  assert.equal(db.one("SELECT status FROM crawl_postings WHERE source_id = 't_a' AND external_id = '9'").status, 'removed', 'başqa ölkə elanı əhatədən kənardır');

  // İkinci işləmə: lastmod dəyişməyən səhifələr yüklənmir; 2 №-li elan sitemap-dən çıxıb (köhnəlmiş kimi işarələyirik)
  site.sitemap.a = sitemapXml([[`${bases.a}/job/1`, '2026-12-01'], [`${bases.a}/job/3`, null], [`${bases.a}/job/9`, null]]);
  db.run("UPDATE crawl_postings SET last_seen_at = datetime('now','-10 days') WHERE source_id = 't_a' AND external_id = '2'");
  hits.length = 0;
  const ra2 = await engine.runSource('t_a');
  assert.equal(ra2.closed, 1);
  assert.ok(!hits.includes('/a/job/1'), 'dəyişməyən elan yenidən yüklənmədi');
  assert.ok(!hits.includes('/a/job/9'), 'əhatədən kənar elan yenidən yüklənmədi');
  assert.equal(db.one("SELECT status FROM crawl_jobs WHERE company_norm = 'azersun'").status, 'archived');

  // Mənbələrdən biri bağlananda birləşmiş vakansiya aktiv qalır, hər ikisi bağlananda arxivə düşür
  site.pages['b/job/77'] = 404;
  site.sitemap.b = sitemapXml([[`${bases.b}/job/77`, '2026-12-05']]);
  await engine.runSource('t_b');
  assert.equal(db.one('SELECT status, sources_count FROM crawl_jobs WHERE id = ?', kb.id).sources_count, 1);
  assert.equal(db.one('SELECT status FROM crawl_jobs WHERE id = ?', kb.id).status, 'active');
});

test('403 cavabı mənbəni dayandırır, növbəti işləmə ötürülür', async () => {
  const { engine, sitemapJsonLdConnector } = await mods();
  site.robots.c = 'User-agent: *\nAllow: /';
  site.sitemap.c = sitemapXml([[`${bases.c}/job/1`, null]]);
  site.pages['c/job/1'] = 403;
  engine.registerConnector(fakeConnector(sitemapJsonLdConnector, 'c'));
  const r = await engine.runSource('t_c');
  assert.equal(r.status, 'stopped');
  const s = (await engine.listSources()).find((x) => x.id === 't_c');
  assert.equal(s.status, 'paused_blocked');
  hits.length = 0;
  assert.equal((await engine.runSource('t_c')).status, 'skipped');
  assert.equal(hits.length, 0, 'dayandırılmış mənbəyə sorğu getmir');
});

test('robots.txt qadağası və şərtlər (ToS) qadağası mənbəni dayandırır', async () => {
  const { engine, sitemapJsonLdConnector } = await mods();
  site.robots.d = 'User-agent: *\nDisallow: /';
  site.sitemap.d = sitemapXml([[`${bases.d}/job/1`, null]]);
  engine.registerConnector(fakeConnector(sitemapJsonLdConnector, 'd'));
  assert.equal((await engine.runSource('t_d')).status, 'stopped');
  assert.equal((await engine.listSources()).find((x) => x.id === 't_d').status, 'paused_robots');

  engine.registerConnector(fakeConnector(sitemapJsonLdConnector, 'e', { tos: { allowed: false, note: 'qadağa' } }));
  hits.length = 0;
  assert.equal((await engine.runSource('t_e')).status, 'skipped');
  assert.equal(hits.length, 0);
  // Real connector-lar: şərtləri qadağan edən saytlar sönülüdür
  const real = await engine.listSources();
  for (const id of ['boss', 'hellojob', 'birjob']) assert.equal(real.find((x) => x.id === id).status, 'paused_tos', id);
});

test('Softon API: səhifələmə, sorğu limiti, su nişanı, əlaqə sahələri saxlanmır', async () => {
  const { engine, db } = await mods();
  const row = (id, title, extra = {}) => ({ id, title, company: 'Pasha Bank', city: 'Bakı', description: `<p>${title} vəzifəsi</p>`,
    url: `https://boss.az/vacancies/${id}`, source_name: 'boss.az', first_seen_at: `2027-01-0${id}T00:00:00Z`, active: true,
    contact_phone: '+994501112233', contact_email: 'hr@pasha.az', ...extra });
  softonPages = {
    first: { data: [row(1, 'Analitik'), row(2, 'Dizayner')], meta: { next: 'p2' }, error: null },
    p2: { data: [row(3, 'Proqramçı', { active: false })], meta: { next: null }, error: null },
  };
  const r = await engine.runSource('softon');
  assert.equal(r.status, 'ok', r.note);
  assert.equal(r.requests, 2);
  assert.equal(r.created, 2);
  const ps = db.all("SELECT * FROM crawl_postings WHERE source_id = 'softon' ORDER BY external_id");
  assert.equal(ps.length, 3);
  assert.equal(ps[2].status, 'closed');
  assert.ok(ps.every((p) => !/994501112233|hr@pasha/.test(JSON.stringify(p))));
  assert.equal(ps[0].origin_name, 'boss.az');
  const state = JSON.parse(db.one("SELECT state FROM crawl_sources WHERE id = 'softon'").state);
  assert.equal(state.softon.watermark, '2027-01-03T00:00:00Z');
});
