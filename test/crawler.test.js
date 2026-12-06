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

  // Sayt robots.txt-ni açdı: gözləmə müddəti keçəndən sonra mənbə özü bərpa olunur
  site.robots.d = 'User-agent: *\nAllow: /';
  site.pages['d/job/1'] = jobPage({ title: 'Satış meneceri', company: 'D MMC', city: 'Bakı', desc: LONG });
  const { run: dbRun } = await import('../server/db.js');
  dbRun("UPDATE crawl_sources SET paused_until = ? WHERE id = 't_d'", new Date(Date.now() - 1000).toISOString());
  assert.equal((await engine.runSource('t_d')).status, 'ok');
  assert.equal((await engine.listSources()).find((x) => x.id === 't_d').status, 'active');

  // robots.txt müvəqqəti açılmır (503): mənbə həmişəlik dayandırılmır, sadəcə bu dəfə xəta
  site.status.d = 503;
  const tmp = await engine.runSource('t_d');
  delete site.status.d;
  assert.equal(tmp.status, 'error');
  assert.match(tmp.note, /robots\.txt açılmadı/);
  assert.equal((await engine.listSources()).find((x) => x.id === 't_d').status, 'active');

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

test('HTML connector-lar: position.az, vakansiya.az, jobsearch.az sahələri və əlaqə bölməsinin kəsilməsi', async () => {
  const position = (await import('../server/crawler/sources/position.js')).default;
  const vakansiya = (await import('../server/crawler/sources/vakansiya.js')).default;
  const jobsearch = (await import('../server/crawler/sources/jobsearch.js')).default;

  const p = position.normalize({ html: `<span class="vacancy-title vacancy-lang-element vacancy-az" style="display: block">Mühasib</span>
    <span class="vacancy-company-header-title">AzServis MMC </span><span class="vacancy-date">Müddət: 2026-12-03 - 2027-01-03</span>
    <div><b>Şəhər:</b><p><span>Bakı</span></p></div>
    <div class="vacancy-text col-12 vacancy-lang-element vacancy-az" style="display: block"><p>Uçot aparmaq</p><h4>Oxşar vakansiyalar</h4></div>
    <div class="vacancy-text col-12 vacancy-lang-element vacancy-ru" style="display: none"></div>` });
  assert.equal(p.title, 'Mühasib');
  assert.equal(p.company, 'AzServis MMC');
  assert.equal(p.city, 'Bakı');
  assert.equal(p.validThrough, '2027-01-03T23:59:59+04:00');
  assert.ok(!p.descriptionHtml.includes('Oxşar'));

  const v = vakansiya.normalize({ html: `<span class="jsjobs-main-page-title">Ofis Meneceri </span>
    <span class="jsjobs-company-name"><a class="js_job_company_anchor" href="#">Rsir group</a></span></span>
    <span class="jsjobs-location-wrap">Baku</span>
    <div class="jsjobs-jobmore-info"><span>Təsviri</span><div>Zənglərə cavab vermək</div></div>
    <div id="jsjobs-overview"><span class="js_job_data_title">Əlavə edilib:</span> <span class="js_job_data_value">20-11-2026</span>
    <span class="js_job_data_title">Əmək haqqı:</span> <span class="js_job_data_value"> 500 - 800 azn </span></div>
    <div id="jsjobs-overview"><span>Əlaqə məlumatı</span> +994 50 111 22 33</div>` });
  assert.equal(v.title, 'Ofis Meneceri');
  assert.equal(v.company, 'Rsir group');
  assert.deepEqual([v.salaryMin, v.salaryMax, v.salaryCurrency], [500, 800, 'AZN']);
  assert.equal(v.postedAt, '2026-11-20T00:00:00+04:00');
  assert.ok(!v.descriptionHtml.includes('Əlaqə') && !v.descriptionHtml.includes('994'), 'əlaqə bölməsi oxunmur');
  assert.equal(vakansiya.aiAllowed, false);

  const j = jobsearch.normalize({ html: '<meta property="og:title" content="Servis mühəndisi - Equip Master MMC | JobSearch.az"><meta name="description" content="Qısa təsvir">' });
  assert.deepEqual([j.title, j.company, j.description], ['Servis mühəndisi', 'Equip Master MMC', 'Qısa təsvir']);
});

test('lastmod verməyən sayt: aktiv elan refreshDays ərzində yenidən yüklənmir', async () => {
  const { engine } = await mods();
  const { links, pick } = await import('../server/crawler/parsers.js');
  site.robots.e = 'User-agent: *\nAllow: /';
  site.pages['e/list'] = `<a href="/job/5">x</a>`;
  site.pages['e/job/5'] = '<h1>Sürücü</h1><b>Wolt</b>';
  engine.registerConnector({
    id: 't_html', name: 'html', homepage: `${bases.e}/`, refreshDays: 3, tos: { allowed: true },
    async list({ fetcher }) {
      const r = await fetcher.get(`${bases.e}/list`);
      return { items: [...links(r.text, /href="(\/job\/(\d+))"/g, bases.e)].map(([url, m]) => ({ externalId: m[2], url, lastmod: null })), complete: true };
    },
    async detail({ fetcher }, item) { return { html: (await fetcher.get(item.url)).text }; },
    normalize: ({ html }) => ({ title: pick(html, /<h1>(.*?)<\/h1>/), company: pick(html, /<b>(.*?)<\/b>/) }),
  });
  assert.equal((await engine.runSource('t_html')).created, 1);
  hits.length = 0;
  const r2 = await engine.runSource('t_html');
  assert.equal(r2.fetched, 0);
  assert.ok(!hits.includes('/e/job/5'));
});

test('real connector-lar: icazə verən mənbələr aktivdir, qadağan edənlər dayandırılıb', async () => {
  const { engine } = await mods();
  const s = Object.fromEntries((await engine.listSources()).map((x) => [x.id, x.status]));
  for (const id of ['smartjob', 'position', 'vakansiya', 'jobsearch', 'softon']) assert.equal(s[id], 'active', id);
  for (const id of ['boss', 'hellojob', 'birjob']) assert.equal(s[id], 'paused_tos', id);
});

test('aqreqatora ötürmə: moderasiya, toplu təsdiq, arxiv → expired, opt-out → removed', async () => {
  const { engine, db } = await mods();
  const agg = await import('../server/modules/job-aggregator.js');
  const store = await import('../server/crawler/store.js');
  db.run("INSERT INTO companies (id, name) VALUES ('co_crawl', 'Crawler test')");
  db.run("INSERT INTO users (id, company_id, email, name, role, password_hash) VALUES ('u_crawl', 'co_crawl', 'o@x.az', 'Owner', 'owner', 'x')");

  const pub = await engine.publishNow();
  assert.ok(pub.created >= 3, JSON.stringify(pub));
  const pending = agg.listJobs('co_crawl', { status: 'pending', limit: 200 });
  const kb = pending.find((j) => /Kapital/i.test(j.employer || ''));
  assert.ok(kb, 'birləşdirilmiş vakansiya moderasiyaya düşür');
  assert.equal(kb.origin, 'crawler');
  assert.ok(kb.rights_confirmed);
  assert.match(kb.rights_note, /Açıq səhifə/);
  assert.ok(kb.source_url.startsWith(bases.a), 'aktiv mənbənin linki göstərilir');
  assert.ok(!pending.some((j) => j.employer === 'Azersun'), 'arxiv vakansiyası ötürülmür');
  assert.equal(agg.publicJobs('co_crawl').total, 0, 'təsdiqsiz heç nə dərc olunmur');

  // Təkrar ötürmə dublikat yaratmır
  const again = await engine.publishNow();
  assert.equal(again.created, 0);

  agg.moderateJob('co_crawl', 'u_crawl', kb.id, 'approved');
  let feed = agg.publicJobs('co_crawl');
  assert.equal(feed.total, 1);
  assert.ok(feed.items[0].description.length <= 500, 'lentdə yalnız qısa çıxarış');

  // Toplu təsdiq: t_a mənbəsindən gözləyən qalan vakansiyalar
  const bulk = agg.bulkModerate('co_crawl', 'u_crawl', { crawlSource: 't_a', status: 'approved' });
  assert.ok(bulk.changed >= 1);
  assert.ok(agg.publicJobs('co_crawl').items.some((j) => j.employer === 'Wolt'));
  assert.throws(() => agg.bulkModerate('co_crawl', 'u_crawl', { crawlSource: 'yoxdur', status: 'approved' }));

  // Mənbədə bağlanan vakansiya lentdən çıxır və expired olur
  const p = db.one("SELECT id FROM crawl_postings WHERE source_id = 't_a' AND external_id = '1'");
  store.closePosting(p.id, 'gone');
  await engine.publishNow();
  assert.equal(db.one('SELECT status FROM aggregator_jobs WHERE id = ?', kb.id).status, 'expired');
  assert.ok(!agg.publicJobs('co_crawl').items.some((j) => j.id === kb.id));
  assert.throws(() => agg.moderateJob('co_crawl', 'u_crawl', kb.id, 'approved'), /bağlanıb/);

  // Sayt sahibi imtina etdi: elanlar və mətn silinir
  const html = db.one("SELECT a.id FROM aggregator_jobs a JOIN crawl_postings p ON p.job_id = a.crawl_job_id WHERE p.source_id = 't_html'");
  engine.setStatus('t_html', 'opt_out', 'test');
  await engine.publishNow();
  const removed = db.one('SELECT status, description FROM aggregator_jobs WHERE id = ?', html.id);
  assert.equal(removed.status, 'removed');
  assert.equal(removed.description, null);

  // Panel xülasəsi: hər mənbənin son işləməsinin real nəticəsi göstərilir
  const dash = agg.dashboard('co_crawl');
  assert.ok(dash.crawler.linked);
  assert.ok(dash.crawler.sources.some((s) => s.id === 'smartjob'));
  const ta = dash.crawler.sources.find((s) => s.id === 't_a');
  assert.ok(ta.last_run && ta.last_run.listed > 0, 'son işləmənin sayları paneldə var');
  assert.equal(dash.crawler.running, false);
  assert.ok(dash.crawler.lastStartedAt);
  assert.equal(typeof dash.crawler.totals.active_jobs, 'number');
});

test('dublikat: partnyor/RSS elanı varsa crawler-in eyni elanı gizlənir, rəsmi elan silinəndə qayıdır', async () => {
  const { engine, db } = await mods();
  const agg = await import('../server/modules/job-aggregator.js');
  const addCrawlJob = (jobId, title) => {
    db.run(`INSERT INTO crawl_jobs (id, title, title_norm, company, company_norm, city, city_norm, description)
            VALUES (?, ?, ?, 'Dublikat Test MMC', 'dublikat test', 'Bakı', 'baki', 'Qısa təsvir')`, jobId, title, title.toLocaleLowerCase('az'));
    db.run(`INSERT INTO crawl_postings (source_id, external_id, url, job_id, title, company, city, content_hash)
            VALUES ('t_a', ?, ?, ?, ?, 'Dublikat Test MMC', 'Bakı', 'h')`, `dup-${jobId}`, `${bases.a}/job/${jobId}`, jobId, title);
  };
  addCrawlJob('cj_dup_1', 'Satış meneceri');
  addCrawlJob('cj_dup_2', 'Mühasib');
  await engine.publishNow();
  const crawlRow = (jobId) => db.one('SELECT id, status FROM aggregator_jobs WHERE crawl_job_id = ?', jobId);
  assert.equal(crawlRow('cj_dup_1').status, 'pending');
  agg.moderateJob('co_crawl', 'u_crawl', crawlRow('cj_dup_1').id, 'approved');

  // Partnyor eyni vakansiyanı göndərir (şirkət hüquqi formasız, şəhər latınca) → crawler elanı dərhal gizlənir
  const partner = agg.submitPartnerJob('co_crawl', {
    external_id: 'dup-partner-1', title: 'Satış meneceri', employer: 'Dublikat Test', location: 'Baku',
    source_name: 'Dublikat Test', source_url: 'https://employer.example/jobs/sales',
    terms_url: 'https://employer.example/terms', rights_confirmed: true, rights_note: 'İşəgötürən Reedup-a icazə verib.',
  });
  assert.equal(crawlRow('cj_dup_1').status, 'expired');
  assert.equal(crawlRow('cj_dup_2').status, 'pending', 'eyni şirkətin başqa vəzifəsi gizlənmir');
  agg.moderateJob('co_crawl', 'u_crawl', partner.id, 'approved');
  const feed = agg.publicJobs('co_crawl', { q: 'Satış meneceri' });
  assert.equal(feed.total, 1, 'lentdə yalnız bir dəfə');
  assert.equal(feed.items[0].id, partner.id, 'rəsmi elan üstündür');

  // Növbəti crawler işləməsi onu yenidən açmır
  const again = await engine.publishNow();
  assert.ok(again.duplicates >= 1);
  assert.equal(crawlRow('cj_dup_1').status, 'expired');

  // Partnyor elanı lentdən çıxarılanda crawler elanı yenidən moderasiyaya qayıdır
  agg.moderateJob('co_crawl', 'u_crawl', partner.id, 'removed');
  await engine.publishNow();
  assert.equal(crawlRow('cj_dup_1').status, 'pending');
});

test('gündəlik işləmə: bu gün işləyibsə və ya kilid tutulubsa ötürülür (cron + veb proses)', async () => {
  const { engine, db } = await mods();
  const today = new Date(Date.now() + 4 * 3600 * 1000).toISOString().slice(0, 10);
  db.run("INSERT INTO crawl_meta (key, value) VALUES ('last_daily', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", today);
  assert.match((await engine.runDaily()).note, /artıq/);
  db.run("INSERT INTO crawl_meta (key, value) VALUES ('lock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", new Date(Date.now() + 3600e3).toISOString());
  assert.match((await engine.runDaily({ force: true })).note, /Başqa proses/);
  assert.equal(engine.isRunning(), true, 'kilid tutulubsa panel "gedir" göstərir');
  db.run("DELETE FROM crawl_meta WHERE key = 'lock'");

  // Proses ortada dayanıbsa (köhnə kilid), "last_daily" yazılmayıb — həmin gün yenidən işləyir
  db.run("DELETE FROM crawl_meta WHERE key = 'last_daily'");
  db.run("INSERT INTO crawl_meta (key, value) VALUES ('lock', ?)", new Date(Date.now() - 60e3).toISOString());
  const r = await engine.runDaily();
  assert.notEqual(r.status, 'skipped');
  assert.equal(db.one("SELECT value FROM crawl_meta WHERE key = 'last_daily'").value, today);
  assert.equal(db.one("SELECT value FROM crawl_meta WHERE key = 'lock'"), undefined, 'kilid buraxılır');
});

test('"İndi topla": söndürülübsə başlamır, təkrar basmada gözləmə müddəti var', async () => {
  const { engine, db } = await mods();
  const { config } = await import('../server/config.js');
  assert.equal(engine.startManualRun().started, false, 'CRAWLER_ENABLED olmadan başlamır');
  config.crawler.enabled = true;
  try {
    db.run("DELETE FROM crawl_meta WHERE key IN ('lock', 'last_manual')");
    assert.equal(engine.startManualRun().started, true);
    const again = engine.startManualRun();
    assert.equal(again.started, false);
    assert.match(again.reason, /dəqiqə/);
    for (let i = 0; i < 200 && engine.isRunning(); i++) await new Promise((res) => setTimeout(res, 50));
    assert.equal(engine.isRunning(), false, 'işləmə bitəndə kilid açılır');
  } finally {
    config.crawler.enabled = false;
  }
});

test('bir neçə şirkət olduqda: sahib toplayıcını bir dəfə öz şirkətinə bağlayır', async () => {
  const { engine, db } = await mods();
  const pub = await import('../server/crawler/publish.js');
  db.run("INSERT INTO companies (id, name) VALUES ('co_other', 'Başqa şirkət')");
  assert.equal(pub.targetCompanyId(), null, 'iki şirkət var — avtomatik seçilmir');
  assert.equal((await engine.publishNow()).skipped !== undefined, true);
  assert.ok(pub.canClaim());
  assert.ok(pub.claimCompany('co_crawl'));
  assert.equal(pub.targetCompanyId(), 'co_crawl');
  assert.equal(pub.claimCompany('co_other'), false, 'ikinci dəfə bağlamaq olmur');
  const agg = await import('../server/modules/job-aggregator.js');
  assert.equal(agg.dashboard('co_other').crawler.linked, false);
  assert.equal(agg.dashboard('co_crawl').crawler.claimable, false);
});
