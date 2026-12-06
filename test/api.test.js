// İnteqrasiya testi: real HTTP server + müvəqqəti DB + "mock" AI provayderi (API açarı və xərc olmadan).
// İşə salmaq: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}/ai/api/`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reedup-ai-test-'));
let proc;
let cookie = '';

async function call(p, { method = 'GET', body, form, headers = {} } = {}) {
  const h = { ...headers, cookie };
  let b;
  if (form) b = form;
  else if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const r = await fetch(BASE + p, { method, body: b, headers: h, redirect: 'manual' });
  const sc = r.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}

before(async () => {
  proc = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, NODE_ENV: 'test', PORT: String(PORT), BASE_PATH: '/ai', DATA_DIR: dataDir, AI_PROVIDER: 'mock', JWT_SECRET: 'x'.repeat(40), PUBLIC_URL: `http://127.0.0.1:${PORT}`, OUTBOUND_WEBHOOK_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}health`)).ok) return; } catch { /* hələ hazır deyil */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server başlamadı');
});
after(async () => {
  if (proc && proc.exitCode === null) { const exited = new Promise((r) => proc.once('exit', r)); proc.kill(); await exited; }
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows fayl kilidi — müvəqqəti qovluq OS tərəfindən təmizlənir */ }
});

const CV = `Elvin Məmmədov
elvin.test@example.com  +994 50 123 45 67  Bakı
Baş mühasib — 6 il təcrübə. 1C, Excel, MHBS, vergi uçotu.
ABC MMC, Baş mühasib, 2020–2026. Maliyyə hesabatları, vergi bəyannamələri.
Təhsil: UNEC, Maliyyə, bakalavr, 2018. Dillər: Azərbaycan, ingilis (B2), rus.
Sertifikat: ACCA F3.`;

let vacancyId, candidateId, qsId, interviewToken, interviewId, applicationId;

test('qeydiyyat, sessiya və başlanğıc kredit', async () => {
  const r = await call('auth/register', { method: 'POST', body: { company: 'Test MMC', name: 'Aysel HR', email: 'hr@test.az', password: 'sifre12345' } });
  assert.equal(r.status, 201);
  const me = await call('me');
  assert.equal(me.status, 200);
  assert.equal(me.data.company.credits, 200);
  assert.equal(me.data.user.role, 'owner');
});

test('giriş tələb olunan endpoint sessiyasız 401 qaytarır', async () => {
  const r = await fetch(`${BASE}vacancies`);
  assert.equal(r.status, 401);
});

test('JD generator + ayrı-seçkilik yoxlaması + daxili maaş (məlumat olmadıqda uydurmur)', async () => {
  const r = await call('vacancies/generate', { method: 'POST', body: { title: 'Baş mühasib', notes: 'Yalnız kişilər, 25-35 yaş', languages: ['az', 'en'] } });
  assert.equal(r.status, 200);
  assert.ok(r.data.versions.length >= 1);
  assert.ok(r.data.bias_flags.some((f) => /Yaş/.test(f.issue)), 'yaş həddi aşkarlanmalıdır');
  assert.equal(r.data.salary.available, false);
  const b = await call('vacancies/bias-check', { method: 'POST', body: { text: 'Subay, xoş görünüşlü qadınlar tələb olunur' } });
  assert.ok(b.data.flags.length >= 2);
});

test('vakansiya yaradılır', async () => {
  const r = await call('vacancies', { method: 'POST', body: { title: 'Baş mühasib', department: 'Maliyyə', skills: '1C, Excel, MHBS', requirements: ['3 il təcrübə'], min_experience_years: 3, salary_min: 1500, salary_max: 2200 } });
  assert.equal(r.status, 201);
  vacancyId = r.data.id;
  assert.deepEqual(r.data.skills, ['1C', 'Excel', 'MHBS']);
});

test('CV yüklənir, strukturlaşdırılır, qiymətləndirilir, kredit çıxılır', async () => {
  const form = new FormData();
  form.append('files', new Blob([CV], { type: 'text/plain' }), 'elvin.txt');
  form.append('vacancy_id', vacancyId);
  form.append('consent_processing', 'true');
  form.append('consent_matching', 'true');
  const r = await call('candidates/upload', { method: 'POST', form });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const res = r.data.results[0];
  assert.equal(res.ok, true, res.error);
  candidateId = res.candidate_id;
  assert.equal(typeof res.score, 'number');
  assert.ok(res.score >= 0 && res.score <= 100);
  const c = await call('credits');
  assert.equal(c.data.balance, 200 - 2 - 1); // jd_generate=2 (əvvəlki test), cv_parse=0, cv_score=1
});

test('eyni fayl təkrar yüklənəndə dublikat kimi tanınır', async () => {
  const form = new FormData();
  form.append('files', new Blob([CV], { type: 'text/plain' }), 'elvin-copy.txt');
  form.append('consent_processing', 'true');
  const r = await call('candidates/upload', { method: 'POST', form });
  assert.equal(r.data.results[0].duplicate.type, 'same_file');
});

test('razılıq olmadan yükləmə rədd edilir', async () => {
  const form = new FormData();
  form.append('files', new Blob([CV + ' x'], { type: 'text/plain' }), 'x.txt');
  const r = await call('candidates/upload', { method: 'POST', form });
  assert.equal(r.status, 400);
});

test('sıralama, izah oluna bilən bal və mətn hesabatı', async () => {
  const r = await call(`vacancies/${vacancyId}/ranking`);
  assert.equal(r.data.length, 1);
  applicationId = r.data[0].application_id;
  const c = await call(`candidates/${candidateId}`);
  const s = await call(`scores/${c.data.scores[0].id}`);
  assert.equal(s.data.breakdown.length, 6);
  const weighted = Math.round(s.data.breakdown.reduce((a, b) => a + b.score * b.weight, 0));
  assert.equal(s.data.score, weighted, 'yekun bal çəkili ortalama olmalıdır');
  const t = await call(`scores/${s.data.id}/report.txt`);
  assert.match(t.data, /AI CV TƏHLİLİ HESABATI/);
});

test('uyğunlaşdırma (AI və leksik)', async () => {
  const ai = await call(`vacancies/${vacancyId}/match`, { method: 'POST', body: { limit: 5 } });
  assert.equal(ai.status, 200);
  assert.equal(ai.data.method, 'ai');
  assert.equal(ai.data.matches[0].candidate_id, candidateId);
  const lex = await call(`vacancies/${vacancyId}/match`, { method: 'POST', body: { use_ai: false } });
  assert.equal(lex.data.method, 'lexical');
});

test('sual generatoru və HR redaktəsi', async () => {
  const r = await call('question-sets/generate', { method: 'POST', body: { vacancy_id: vacancyId, count: 5 } });
  assert.equal(r.status, 200);
  qsId = r.data.id;
  const qs = r.data.questions;
  qs.push({ category: 'teamwork', question: 'Komandada fikir ayrılığını necə həll etmisiniz?', look_for: 'konkret nümunə', difficulty: 'medium' });
  const u = await call(`question-sets/${qsId}`, { method: 'PUT', body: { title: 'Redaktə olunmuş', questions: qs.slice(1) } });
  assert.equal(u.data.title, 'Redaktə olunmuş');
  assert.equal(u.data.questions.at(-1).question, 'Komandada fikir ayrılığını necə həll etmisiniz?');
});

test('AI yazılı müsahibə: link → razılıq → cavab → hesabat', async () => {
  const r = await call('interviews', { method: 'POST', body: { candidate_id: candidateId, question_set_id: qsId, vacancy_id: vacancyId } });
  assert.equal(r.status, 201);
  interviewId = r.data.interview.id;
  interviewToken = r.data.link.split('/i/')[1];
  const page = await fetch(r.data.link);
  assert.equal(page.status, 200);

  const pub = await call(`public/interviews/${interviewToken}`);
  assert.equal(pub.data.questions.length, 0, 'razılıqdan əvvəl suallar göstərilməməlidir');
  const blocked = await call(`public/interviews/${interviewToken}/submit`, { method: 'POST', body: { answers: [] } });
  assert.equal(blocked.status, 409);
  const cons = await call(`public/interviews/${interviewToken}/consent`, { method: 'POST', body: { accept: true } });
  const answers = cons.data.questions.map((q) => ({ question_id: q.id, answer: 'ABC MMC-də rüblük hesabatları 1C ilə avtomatlaşdırdım, bağlanma müddəti 10 gündən 4 günə düşdü.' }));
  const sub = await call(`public/interviews/${interviewToken}/submit`, { method: 'POST', body: { answers } });
  assert.equal(sub.status, 200);
  let report = null;
  for (let i = 0; i < 20 && !report; i++) { report = (await call(`interviews/${interviewId}`)).data.report; if (!report) await new Promise((x) => setTimeout(x, 150)); }
  assert.ok(report, 'hesabat avtomatik yaradılmalıdır');
  assert.equal(report.scores.length, 5);
  assert.match(report.disclaimer, /HR/);
  const again = await call(`public/interviews/${interviewToken}/submit`, { method: 'POST', body: { answers } });
  assert.equal(again.status, 409);
  const app = (await call('applications')).data.find((a) => a.id === applicationId);
  assert.equal(app.stage, 'interview');
});

test('etibarsız müsahibə tokeni', async () => {
  const r = await call('public/interviews/yanlis-token');
  assert.equal(r.status, 404);
});

test('HR Assistant cavab verir və söhbət saxlanılır', async () => {
  const r = await call('assistant/chat', { method: 'POST', body: { message: 'Son 7 gündə müraciət edənləri təhlil et' } });
  assert.equal(r.status, 200);
  assert.ok(r.data.answer);
  const conv = await call(`assistant/conversations/${r.data.conversation_id}`);
  assert.equal(conv.data.length, 2);
});

test('mərhələ dəyişikliyi və analitika', async () => {
  await call(`applications/${applicationId}/stage`, { method: 'POST', body: { stage: 'offer' } });
  await call(`applications/${applicationId}/stage`, { method: 'POST', body: { stage: 'hired' } });
  const m = await call('analytics');
  assert.equal(m.data.totals.hires, 1);
  assert.equal(m.data.kpis.offer_acceptance_rate, 100);
  assert.equal(m.data.pipeline.find((p) => p.stage === 'interview').reached, 1);
  const ins = await call('analytics/insights', { method: 'POST', body: {} });
  assert.equal(ins.status, 200);
});

test('inteqrasiya API (X-Api-Key) — vakansiya və müraciət', async () => {
  const k = await call('settings/api-key', { method: 'POST' });
  const key = k.data.api_key;
  const bad = await call('v1/vacancies/ext-1', { method: 'PUT', body: { title: 'X' }, headers: { 'x-api-key': 'yanlis' } });
  assert.equal(bad.status, 401);
  const v = await call('v1/vacancies/ext-1', { method: 'PUT', body: { title: 'Satış meneceri', skills: ['CRM', 'B2B satış'] }, headers: { 'x-api-key': key } });
  assert.equal(v.status, 200);
  const a = await call('v1/applications', { method: 'POST', body: { vacancy_external_id: 'ext-1', candidate_external_id: 'cand-77', cv_text: 'Nigar Əliyeva, satış meneceri, 4 il B2B satış, CRM, danışıqlar. nigar@example.com' }, headers: { 'x-api-key': key } });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.equal(typeof a.data.score.score, 'number');
  const rank = await call('v1/vacancies/ext-1/ranking', { headers: { 'x-api-key': key } });
  assert.equal(rank.data.length, 1);
  const source = await call('aggregator/sources', { method: 'POST', body: {
    source_key: 'boss_az', feed_url: 'https://boss.az/rss/jobs.xml', feed_format: 'rss',
    terms_url: 'https://boss.az/terms', rights_basis: 'official_rss',
    rights_note: 'Test üçün rəsmi icazə qeydi.', rights_confirmed: true, enabled: false,
  } });
  assert.equal(source.status, 201, JSON.stringify(source.data));
  const publicJobs = await call('v1/jobs', { headers: { 'x-api-key': key } });
  assert.equal(publicJobs.status, 200);
  assert.deepEqual(publicJobs.data.items, []);
  const submitted = await call('v1/jobs', { method: 'POST', headers: { 'x-api-key': key }, body: {
    external_id: 'partner-123',
    title: 'Partner data analyst',
    employer: 'Partner LLC',
    source_name: 'Partner LLC',
    source_url: 'https://employer.example/jobs/partner-123',
    terms_url: 'https://employer.example/terms',
    rights_confirmed: true,
    rights_note: 'Employer has authorized Reedup to publish this vacancy.',
  } });
  assert.equal(submitted.status, 201, JSON.stringify(submitted.data));
  assert.equal(submitted.data.status, 'pending');
  const notYetPublic = await call('v1/jobs', { headers: { 'x-api-key': key } });
  assert.deepEqual(notYetPublic.data.items, []);
  const moderated = await call(`aggregator/jobs/${submitted.data.id}/moderation`, { method: 'PUT', body: { status: 'approved' } });
  assert.equal(moderated.data.status, 'approved');
  const partnerFeed = await call('v1/jobs', { headers: { 'x-api-key': key } });
  assert.equal(partnerFeed.data.total, 1);
  assert.equal(partnerFeed.data.items[0].source_name, 'Partner LLC');
  const repeated = await call('v1/jobs', { method: 'POST', headers: { 'x-api-key': key }, body: {
    external_id: 'partner-123',
    title: 'Partner data analyst',
    employer: 'Partner LLC',
    source_name: 'Partner LLC',
    source_url: 'https://employer.example/jobs/partner-123',
    terms_url: 'https://employer.example/terms',
    rights_confirmed: true,
    rights_note: 'Employer has authorized Reedup to publish this vacancy.',
  } });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.data.status, 'approved');
  const unauthenticatedJobs = await fetch(`${BASE}v1/jobs`);
  assert.equal(unauthenticatedJobs.status, 401);
  const unauthenticatedSubmission = await fetch(`${BASE}v1/jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ external_id: 'unauthenticated', title: 'Should be rejected' }),
  });
  assert.equal(unauthenticatedSubmission.status, 401);
});

test('kredit limiti və kreditsiz əməliyyatın bloklanması', async () => {
  await call('settings/limits', { method: 'PUT', body: { monthly_credit_limit: 1 } });
  const r = await call('vacancies/generate', { method: 'POST', body: { title: 'Kassir' } });
  assert.equal(r.status, 402);
  await call('settings/limits', { method: 'PUT', body: { monthly_credit_limit: '' } });
  const logs = await call('ai-logs');
  assert.ok(logs.data.summary.length > 0);
});

test('namizədin məlumatlarının silinməsi (cascade)', async () => {
  const d = await call(`candidates/${candidateId}`, { method: 'DELETE' });
  assert.equal(d.data.deleted, true);
  assert.equal((await call(`candidates/${candidateId}`)).status, 404);
  assert.equal((await call(`interviews/${interviewId}`)).status, 404);
});

test('viewer rolu dəyişiklik edə bilmir', async () => {
  await call('team', { method: 'POST', body: { name: 'Baxan', email: 'viewer@test.az', password: 'sifre12345', role: 'viewer' } });
  await call('auth/logout', { method: 'POST' });
  cookie = '';
  await call('auth/login', { method: 'POST', body: { email: 'viewer@test.az', password: 'sifre12345' } });
  const r = await call('vacancies', { method: 'POST', body: { title: 'X' } });
  assert.equal(r.status, 403);
  assert.equal((await call('aggregator')).status, 403);
  const other = await call('auth/login', { method: 'POST', body: { email: 'viewer@test.az', password: 'yanlis-sifre' } });
  assert.equal(other.status, 401);
});
