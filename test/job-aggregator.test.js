import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reedup-aggregator-test-'));
process.env.NODE_ENV = 'test';
process.env.DATA_DIR = dataDir;
process.env.DB_FILE = path.join(dataDir, 'aggregator.sqlite');

const { run, db } = await import('../server/db.js');
const aggregator = await import('../server/modules/job-aggregator.js');

before(() => {
  run("INSERT INTO companies (id, name) VALUES ('co_agg_test', 'Aggregator test')");
  run("INSERT INTO companies (id, name) VALUES ('co_agg_other', 'Other tenant')");
});

after(() => {
  db.close();
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows file lock cleanup is deferred to the OS. */ }
});

const sourceInput = (overrides = {}) => ({
  source_key: 'boss_az',
  feed_url: 'https://boss.az/rss/jobs.xml',
  feed_format: 'rss',
  terms_url: 'https://boss.az/terms',
  rights_basis: 'written_permission', // boss_az şərtlərinə görə yalnız yazılı icazə ilə qoşulur
  rights_note: 'Boss.az ilə yazılı tərəfdaşlıq müqaviləsi (test).',
  rights_confirmed: true,
  enabled: false,
  poll_interval_min: 360,
  field_map: {},
  ...overrides,
});

test('RSS parser maps job fields and strips markup', () => {
  const parsed = aggregator.parseXmlFeed(`<?xml version="1.0"?>
    <rss><channel><item><guid>j-1</guid><title><![CDATA[İT <b>mütəxəssisi</b>]]></title>
    <company>Şirkət &amp; Co</company><location>Bakı</location>
    <link>https://boss.az/vacancies/1?utm_source=feed</link>
    <description><![CDATA[<p>Node.js və API</p>]]></description>
    <pubDate>2026-12-01T10:00:00Z</pubDate></item></channel></rss>`);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'İT mütəxəssisi');
  assert.equal(parsed[0].employer, 'Şirkət & Co');
  assert.equal(parsed[0].description, 'Node.js və API');
  assert.equal(parsed[0].url, 'https://boss.az/vacancies/1?utm_source=feed');
});

test('Atom parser reads link attributes and JSON API field maps', () => {
  const atom = aggregator.parseXmlFeed('<feed><entry><id>urn:job:2</id><title>Analitik</title><link rel="alternate" href="https://boss.az/vacancies/2"/><summary>Bakı</summary></entry></feed>', 'atom');
  assert.equal(atom[0].url, 'https://boss.az/vacancies/2');
  assert.equal(atom[0].description, 'Bakı');

  const json = aggregator.parseJsonFeed(JSON.stringify({ data: { jobs: [{ posting: { id: 'j3', role: 'Mühəndis', url: 'https://boss.az/vacancies/3' } }] } }), {
    id: 'posting.id', title: 'posting.role', employer: 'employer', location: 'city', employment_type: 'type',
    description: 'summary', url: 'posting.url', published_at: 'date', salary_min: 'min', salary_max: 'max', currency: 'currency',
  });
  assert.equal(json[0].title, 'Mühəndis');
  assert.equal(json[0].url, 'https://boss.az/vacancies/3');
});

test('robots policy honors specific crawler groups and most-specific allow rules', () => {
  const policy = `User-agent: *
Disallow: /feeds
Allow: /feeds/jobs.xml

User-agent: ReedupAggregator
Disallow: /api/private`;
  assert.equal(aggregator.isRobotsPathAllowed(policy, '/feeds/jobs.xml', 'OtherBot/1.0'), true);
  assert.equal(aggregator.isRobotsPathAllowed(policy, '/feeds/secret.xml', 'OtherBot/1.0'), false);
  assert.equal(aggregator.isRobotsPathAllowed(policy, '/api/private', 'ReedupAggregator/1.0'), false);
  assert.equal(aggregator.isRobotsPathAllowed(policy, '/feeds/secret.xml', 'ReedupAggregator/1.0'), true);
});

test('job normalization does not invent an empty salary and removes tracking parameters', () => {
  const missingSalary = aggregator.normalizeFeedItem({
    title: 'Analitik', url: 'https://boss.az/jobs/1?utm_source=feed',
    salary_min: '', salary_max: '',
  });
  assert.equal(missingSalary.salaryMin, null);
  assert.equal(missingSalary.salaryMax, null);
  assert.equal(missingSalary.canonicalUrl, 'https://boss.az/jobs/1');
  const salaryFloor = aggregator.normalizeFeedItem({
    title: 'Analitik', url: 'https://boss.az/jobs/2', salary_min: '1200', salary_max: '',
  });
  assert.equal(salaryFloor.salaryMin, 1200);
  assert.equal(salaryFloor.salaryMax, null);
});

test('source configuration requires permission and the selected source host', () => {
  assert.throws(
    () => aggregator.saveSource('co_agg_test', null, sourceInput({ rights_confirmed: false })),
    { status: 400 },
  );
  assert.throws(
    () => aggregator.saveSource('co_agg_test', null, sourceInput({ feed_url: 'https://example.com/feed.xml' })),
    { status: 400 },
  );
  assert.throws(
    () => aggregator.saveSource('co_agg_test', null, sourceInput({
      feed_format: 'json', api_key_env: 'JWT_SECRET',
    })),
    { status: 400 },
  );
  // Şərtləri avtomatik toplamanı qadağan edən saytlar yalnız yazılı icazə ilə qoşulur
  for (const key of ['boss_az', 'hellojob_az']) {
    const host = key === 'boss_az' ? 'boss.az' : 'hellojob.az';
    assert.throws(
      () => aggregator.saveSource('co_agg_test', null, sourceInput({
        source_key: key, rights_basis: 'official_rss', feed_url: `https://${host}/rss.xml`, terms_url: `https://${host}/terms`,
      })),
      { status: 400, code: 'written_permission_required' },
    );
  }
  const catalog = aggregator.listSourceCatalog();
  assert.deepEqual(catalog.filter((s) => s.restricted).map((s) => s.key).sort(), ['boss_az', 'busy_az', 'ejob_az', 'hellojob_az']);
  assert.equal(catalog.find((s) => s.key === 'jobsearch_az').restricted, false);
  // İşləməyən saytlar formda göstərilmir və əlavə olunmur
  assert.ok(!catalog.some((s) => ['job_az', 'rabota_az', 'offer_az'].includes(s.key)));
  assert.throws(
    () => aggregator.saveSource('co_agg_test', null, sourceInput({ source_key: 'job_az', feed_url: 'https://job.az/rss.xml', terms_url: 'https://job.az/terms' })),
    { status: 400, code: 'source_unavailable' },
  );
  const source = aggregator.saveSource('co_agg_test', null, sourceInput());
  assert.equal(source.source_key, 'boss_az');
  assert.equal(source.enabled, false);
  assert.equal(aggregator.listSources('co_agg_test').length, 1);
});

test('public feed returns only approved, fresh jobs for its tenant', () => {
  const source = aggregator.listSources('co_agg_test')[0];
  aggregator.saveSource('co_agg_test', null, sourceInput({ enabled: true }), source.id);
  const jobId = 'job_agg_test';
  run(`INSERT INTO aggregator_jobs (id, company_id, fingerprint, title, employer, location, status)
       VALUES (?, 'co_agg_test', 'fp_approved', 'Data analyst', 'Example LLC', 'Baku', 'pending')`, jobId);
  run(`INSERT INTO aggregator_job_sources (id, company_id, job_id, source_id, external_id, canonical_url)
       VALUES ('js_agg_test', 'co_agg_test', ?, ?, 'ext-1', 'https://boss.az/vacancies/approved')`, jobId, source.id);
  aggregator.moderateJob('co_agg_test', null, jobId, 'approved');
  run(`INSERT INTO aggregator_jobs (id, company_id, fingerprint, title, status)
       VALUES ('job_agg_pending', 'co_agg_test', 'fp_pending', 'Pending role', 'pending')`);
  run(`INSERT INTO aggregator_job_sources (id, company_id, job_id, source_id, external_id, canonical_url)
       VALUES ('js_agg_pending', 'co_agg_test', 'job_agg_pending', ?, 'ext-2', 'https://boss.az/vacancies/pending')`, source.id);

  const result = aggregator.publicJobs('co_agg_test', { q: 'data analyst' });
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, jobId);
  assert.equal(result.items[0].source_url, 'https://boss.az/vacancies/approved');
  assert.equal(aggregator.publicJobs('co_agg_other').total, 0);
  aggregator.moderateJob('co_agg_test', null, jobId, 'removed');
  assert.equal(aggregator.publicJobs('co_agg_test').total, 0);
});

test('partner API requires rights, queues moderation, deduplicates, and re-moderates changes', () => {
  const input = {
    external_id: 'partner-position-1',
    title: 'Partner data analyst',
    employer: 'Partner LLC',
    location: 'Baku',
    employment_type: 'full-time',
    description: 'Build business reports',
    source_name: 'Partner LLC',
    source_url: 'https://employer.example/jobs/analyst?utm_source=reedup',
    terms_url: 'https://employer.example/terms',
    rights_confirmed: true,
    rights_note: 'Employer has authorized Reedup to publish this vacancy.',
  };
  assert.throws(
    () => aggregator.submitPartnerJob('co_agg_test', { ...input, rights_confirmed: false }),
    { status: 400 },
  );
  assert.throws(
    () => aggregator.submitPartnerJob('co_agg_test', { ...input, terms_url: 'http://employer.example/terms' }),
    { status: 400 },
  );

  const submitted = aggregator.submitPartnerJob('co_agg_test', input);
  assert.equal(submitted.created, true);
  assert.equal(submitted.status, 'pending');
  assert.equal(aggregator.publicJobs('co_agg_test', { q: input.title }).total, 0);
  const pending = aggregator.listJobs('co_agg_test', { q: input.title })[0];
  assert.equal(pending.source_name, 'Partner LLC');
  assert.equal(pending.rights_confirmed, true);

  aggregator.moderateJob('co_agg_test', null, submitted.id, 'approved');
  const repeated = aggregator.submitPartnerJob('co_agg_test', input);
  assert.deepEqual(repeated, {
    id: submitted.id, external_id: input.external_id, status: 'approved', created: false, changed: false,
  });
  const feed = aggregator.publicJobs('co_agg_test', { q: input.title });
  assert.equal(feed.total, 1);
  assert.equal(feed.items[0].source_url, 'https://employer.example/jobs/analyst');
  assert.equal(feed.items[0].source_name, 'Partner LLC');
  assert.equal(aggregator.publicJobs('co_agg_other', { q: input.title }).total, 0);

  const revised = aggregator.submitPartnerJob('co_agg_test', { ...input, title: 'Senior partner data analyst' });
  assert.equal(revised.status, 'pending');
  assert.equal(revised.changed, true);
  assert.equal(aggregator.publicJobs('co_agg_test', { q: 'Senior partner' }).total, 0);
  assert.throws(
    () => aggregator.submitPartnerJob('co_agg_test', { ...input, external_id: 'partner-position-2', title: 'Senior partner data analyst' }),
    { status: 409 },
  );
});

test('authorized RSS collection imports and deduplicates feed records', async () => {
  const source = aggregator.saveSource('co_agg_other', null, sourceInput({
    source_key: 'jobsearch_az',
    feed_url: 'https://jobsearch.az/feeds/jobs.xml',
    terms_url: 'https://jobsearch.az/terms',
    enabled: true,
  }));
  const originalFetch = globalThis.fetch;
  const feed = `<?xml version="1.0"?><rss><channel>
    <item><guid>remote-1</guid><title>Data engineer</title><company>Example LLC</company><location>Baku</location><link>https://jobsearch.az/jobs/1</link></item>
    <item><guid>remote-2</guid><title>Data engineer</title><company>Example LLC</company><location>Baku</location><link>https://jobsearch.az/jobs/2</link></item>
  </channel></rss>`;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /', { status: 200 });
    return new Response(feed, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
  };
  try {
    const result = await aggregator.collectSource('co_agg_other', source.id);
    assert.deepEqual(result, { found: 2, imported: 1, updated: 1, skipped: 0 });
    const pending = aggregator.listJobs('co_agg_other', { status: 'pending' });
    assert.equal(pending.length, 1);
    aggregator.moderateJob('co_agg_other', null, pending[0].id, 'approved');
    assert.equal(aggregator.publicJobs('co_agg_other').total, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('disabled feeds cannot be collected', async () => {
  const source = aggregator.listSources('co_agg_test')[0];
  aggregator.disableSource('co_agg_test', source.id);
  await assert.rejects(aggregator.collectSource('co_agg_test', source.id), { status: 409 });
});

test('feed collection does not expire fresh partner API jobs; stale ones expire and revive on resubmit', async () => {
  const source = aggregator.listSources('co_agg_other')[0]; // əvvəlki testdə əlavə olunmuş aktiv RSS mənbəyi
  const input = {
    external_id: 'partner-keep-1', title: 'Partner backend developer', employer: 'Partner LLC', location: 'Baku',
    source_name: 'Partner LLC', source_url: 'https://employer.example/jobs/backend',
    terms_url: 'https://employer.example/terms', rights_confirmed: true, rights_note: 'Employer authorized Reedup.',
  };
  const submitted = aggregator.submitPartnerJob('co_agg_other', input);
  aggregator.moderateJob('co_agg_other', null, submitted.id, 'approved');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (new URL(String(url)).pathname === '/robots.txt'
    ? new Response('User-agent: *\nAllow: /', { status: 200 })
    : new Response('<?xml version="1.0"?><rss><channel></channel></rss>', { status: 200, headers: { 'content-type': 'application/rss+xml' } }));
  const status = () => aggregator.listJobs('co_agg_other', { status: 'all', q: input.title })[0].status;
  try {
    await aggregator.collectSource('co_agg_other', source.id);
    assert.equal(status(), 'approved');
    assert.equal(aggregator.publicJobs('co_agg_other', { q: input.title }).total, 1);

    run("UPDATE aggregator_jobs SET updated_at = datetime('now', '-400 days') WHERE id = ?", submitted.id);
    await aggregator.collectSource('co_agg_other', source.id);
    assert.equal(status(), 'expired');
  } finally {
    globalThis.fetch = originalFetch;
  }
  const again = aggregator.submitPartnerJob('co_agg_other', input);
  assert.equal(again.status, 'pending');
  assert.equal(again.changed, false);
});
