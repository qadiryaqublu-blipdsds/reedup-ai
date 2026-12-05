// P2/P3 inteqrasiya testi: real HTTP server + müvəqqəti DB + mock AI. İşə salmaq: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import jwt from 'jsonwebtoken';

const PORT = 19000 + Math.floor(Math.random() * 1000);
const ROOT = `http://127.0.0.1:${PORT}/ai/`;
const BASE = `${ROOT}api/`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reedup-p2-test-'));
let proc;
let cookie = '';

async function call(p, { method = 'GET', body, form, auth = true } = {}) {
  const h = auth ? { cookie } : {};
  let b;
  if (form) b = form;
  else if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const r = await fetch(BASE + p, { method, body: b, headers: h, redirect: 'manual' });
  const sc = r.headers.get('set-cookie');
  if (auth && sc) cookie = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
}
const pub = (p, o = {}) => call(p, { ...o, auth: false });
const tokenOf = (link) => link.split('/').pop();
const ok = (r, s = 200) => assert.equal(r.status, s, JSON.stringify(r.data).slice(0, 400));
const outboundWhatsapp = () => fs.existsSync(path.join(dataDir, 'whatsapp-mock.ndjson'))
  ? fs.readFileSync(path.join(dataDir, 'whatsapp-mock.ndjson'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
  : [];
async function postWhatsappMessage(messageId, text) {
  const body = JSON.stringify({
    entry: [{ changes: [{ value: {
      metadata: { phone_number_id: 'wa-test-phone' },
      messages: [{ id: messageId, from: '994555000111', type: 'text', text: { body: text } }],
    } }] }],
  });
  const signature = `sha256=${crypto.createHmac('sha256', 'wa-test-secret').update(body).digest('hex')}`;
  return fetch(`${BASE}webhooks/whatsapp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    body,
  });
}
async function postLiveKitEvent(event, authorization) {
  const body = JSON.stringify(event);
  const headers = { 'content-type': 'application/webhook+json' };
  if (authorization !== null) {
    headers.authorization = authorization || jwt.sign({
      sha256: crypto.createHash('sha256').update(body).digest('base64'),
    }, 'lk-test-secret', { issuer: 'lk-test-key', expiresIn: '5m' });
  }
  return fetch(`${BASE}webhooks/livekit`, { method: 'POST', headers, body });
}

before(async () => {
  const preload = pathToFileURL(path.resolve('test/mock-whatsapp-fetch.js')).href;
  proc = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${preload}`].filter(Boolean).join(' '), NODE_ENV: 'test', PORT: String(PORT), BASE_PATH: '/ai', DATA_DIR: dataDir, WHATSAPP_MOCK_LOG: path.join(dataDir, 'whatsapp-mock.ndjson'), AI_PROVIDER: 'mock', JWT_SECRET: 'y'.repeat(40), PUBLIC_URL: `http://127.0.0.1:${PORT}`, OUTBOUND_WEBHOOK_URL: '', CREDITS_SIGNUP_BONUS: '2000', META_WA_ACCESS_TOKEN: 'wa-test-access-token', META_WA_VERIFY_TOKEN: 'wa-test-verify', META_WA_APP_SECRET: 'wa-test-secret', META_WA_PHONE_NUMBER_ID: 'wa-test-phone', META_WA_BUSINESS_NUMBER: '994501234567', LIVEKIT_URL: 'wss://test.livekit.cloud', LIVEKIT_API_KEY: 'lk-test-key', LIVEKIT_API_SECRET: 'lk-test-secret' },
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
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows fayl kilidi */ }
});

const CV = `Nərmin Əliyeva
nermin.test@example.com  +994 55 222 33 44  Bakı
Satış meneceri — 5 il təcrübə. CRM, danışıqlar, B2B satış.
XYZ MMC, Satış meneceri, 2021–2026. Rüblük planı 120% icra etdi.
Təhsil: ADU, Marketinq, 2019. Dillər: Azərbaycan, ingilis (C1).`;

let vacancyId, candidateId, applicationId, employeeId;

test('WhatsApp webhook Meta verification and request signature', async () => {
  const verify = await fetch(`${BASE}webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wa-test-verify&hub.challenge=challenge-123`);
  assert.equal(verify.status, 200);
  assert.equal(await verify.text(), 'challenge-123');

  const invalid = await fetch(`${BASE}webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(invalid.status, 401);

  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
  const signature = `sha256=${crypto.createHmac('sha256', 'wa-test-secret').update(body).digest('hex')}`;
  const accepted = await fetch(`${BASE}webhooks/whatsapp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    body,
  });
  assert.equal(accepted.status, 200);
  assert.equal(await accepted.text(), 'EVENT_RECEIVED');
});

test('SMTP-siz server: şifrə bərpası aydın 503 mesajı qaytarır (gizlədilmir)', async () => {
  const r = await pub('auth/forgot', { method: 'POST', body: { email: 'hr@p2.az' } });
  assert.equal(r.status, 503);
  assert.equal(r.data.code, 'smtp_not_configured');
  assert.match(r.data.error, /qurulmayıb/);
});

test('hazırlıq: qeydiyyat, vakansiya, namizəd, müraciət', async () => {
  ok(await call('auth/register', { method: 'POST', body: { company: 'P2 MMC', name: 'Leyla HR', email: 'hr@p2.az', password: 'sifre12345' } }), 201);
  const v = await call('vacancies', { method: 'POST', body: { title: 'Satış meneceri', department: 'Satış', skills: 'CRM, B2B', min_experience_years: 2, salary_min: 1200, salary_max: 1800 } });
  ok(v, 201); vacancyId = v.data.id;
  const fd = new FormData();
  fd.append('files', new Blob([CV], { type: 'text/plain' }), 'nermin.txt');
  fd.append('vacancy_id', vacancyId);
  fd.append('consent_processing', 'true');
  const up = await call('candidates/upload', { method: 'POST', form: fd });
  ok(up);
  candidateId = up.data.results[0].candidate_id;
  assert.ok(candidateId);
  const apps = await call(`applications?vacancy_id=${vacancyId}`);
  applicationId = apps.data[0].id;
  const me = await call('me');
  assert.ok(me.data.credit_costs.voice_interview > 0, 'P2 xərcləri /me-də görünməlidir');
  assert.equal(me.data.livekit_available, true);
});

test('WhatsApp: START → razılıq → ardıcıl cavablar → tamamlanma; imtina və dublikat hadisə', async () => {
  const qs = await call('question-sets/generate', { method: 'POST', body: { vacancy_id: vacancyId, count: 3 } });
  ok(qs);
  const created = await call('interviews', { method: 'POST', body: { candidate_id: candidateId, vacancy_id: vacancyId, question_set_id: qs.data.id, mode: 'whatsapp' } });
  ok(created, 201);
  assert.ok(created.data.whatsapp_link);

  const token = tokenOf(created.data.link);
  const start = await postWhatsappMessage('wa-start-1', `START ${token}`);
  assert.equal(start.status, 200);
  assert.match(outboundWhatsapp().at(-1).text.body, /Davam etmək üçün/);
  const duplicateStart = await postWhatsappMessage('wa-start-1', `START ${token}`);
  assert.equal(duplicateStart.status, 200);
  assert.equal(outboundWhatsapp().length, 1, 'eyni Meta hadisəsi ikinci cavab yaratmamalıdır');

  assert.equal((await postWhatsappMessage('wa-consent-1', 'Bəli')).status, 200);
  const started = await pub(`public/interviews/${token}`);
  ok(started);
  assert.equal(started.data.consent_given, true);
  for (let i = 0; i < started.data.questions.length; i++) {
    assert.equal((await postWhatsappMessage(`wa-answer-${i}`, `Bu sual üzrə konkret nümunə ${i + 1}.`)).status, 200);
  }
  const completed = await call(`interviews/${created.data.interview.id}`);
  ok(completed);
  assert.equal(completed.data.status, 'completed');
  assert.equal(completed.data.answers.length, started.data.questions.length);

  const declined = await call('interviews', { method: 'POST', body: { candidate_id: candidateId, vacancy_id: vacancyId, question_set_id: qs.data.id, mode: 'whatsapp' } });
  ok(declined, 201);
  const declinedToken = tokenOf(declined.data.link);
  assert.equal((await postWhatsappMessage('wa-start-decline', `START ${declinedToken}`)).status, 200);
  assert.equal((await postWhatsappMessage('wa-consent-decline', 'Xeyr')).status, 200);
  const cancelled = await call(`interviews/${declined.data.interview.id}`);
  ok(cancelled);
  assert.equal(cancelled.data.status, 'cancelled');
});

test('LiveKit: planlama, consent, tokenlər, imzalı webhook, yekun status və HR qiymətləndirməsi', async () => {
  const qs = await call('question-sets/generate', { method: 'POST', body: { vacancy_id: vacancyId, count: 3 } });
  ok(qs);
  const scheduledAt = new Date(Date.now() + 5 * 60_000).toISOString();
  const created = await call('interviews', {
    method: 'POST',
    body: { candidate_id: candidateId, vacancy_id: vacancyId, question_set_id: qs.data.id, mode: 'live', scheduled_at: scheduledAt, duration_min: 30 },
  });
  ok(created, 201);
  assert.equal(created.data.interview.meeting_status, 'scheduled');
  const interviewId = created.data.interview.id;
  const token = tokenOf(created.data.link);

  assert.equal((await pub(`public/interviews/${token}/live-token`, { method: 'POST', body: {} })).status, 409);
  ok(await pub(`public/interviews/${token}/consent`, { method: 'POST', body: { accept: true } }));
  assert.equal((await pub(`public/interviews/${token}/live-token`, { method: 'POST', body: {} })).status, 409);
  ok(await pub(`public/interviews/${token}/live-confirm`, { method: 'POST', body: {} }));

  const candidateTicket = await pub(`public/interviews/${token}/live-token`, { method: 'POST', body: {} });
  ok(candidateTicket);
  assert.equal(candidateTicket.data.url, 'wss://test.livekit.cloud');
  assert.ok(candidateTicket.data.token);
  const hrTicket = await call(`interviews/${interviewId}/live-token`, { method: 'POST', body: {} });
  ok(hrTicket);
  assert.ok(hrTicket.data.token);

  const roomName = `reedup-${interviewId}`;
  const joined = {
    id: 'lk-event-joined-1',
    event: 'participant_joined',
    room: { name: roomName },
    participant: { identity: `candidate:${candidateId}`, name: 'Namizəd' },
  };
  assert.equal((await postLiveKitEvent(joined, null)).status, 401);
  assert.equal((await postLiveKitEvent(joined)).status, 200);
  assert.equal((await postLiveKitEvent(joined)).status, 200);
  let details = await call(`interviews/${interviewId}`);
  ok(details);
  assert.equal(details.data.meeting_status, 'in_progress');
  assert.equal(details.data.participants.length, 1, 'təkrar webhook iştirakçını dublikat yaratmamalıdır');

  assert.equal((await postLiveKitEvent({ id: 'lk-event-finished-1', event: 'room_finished', room: { name: roomName } })).status, 200);
  details = await call(`interviews/${interviewId}`);
  ok(details);
  assert.equal(details.data.meeting_status, 'completed');
  const evaluation = await call(`interviews/${interviewId}/evaluation`, {
    method: 'PUT',
    body: { rating: 5, notes: 'Strukturlaşdırılmış cavablar verdi.' },
  });
  ok(evaluation);
  assert.equal(evaluation.data.rating, 5);
  assert.equal((await call(`interviews/${interviewId}/evaluations`)).data.length, 1);
  const report = await call(`interviews/${interviewId}/report`, { method: 'POST', body: {} });
  assert.equal(report.status, 409, 'qeydə alınmayan canlı görüş üçün AI hesabatı yaradılmamalıdır');
});

test('səsli müsahibə: media yüklənir, transkript, follow-up, hesabat; ləğvdə kredit qaytarılır', async () => {
  const qs = await call('question-sets/generate', { method: 'POST', body: { vacancy_id: vacancyId, count: 2 } });
  ok(qs);
  const cr = await call('interviews', { method: 'POST', body: { candidate_id: candidateId, vacancy_id: vacancyId, question_set_id: qs.data.id, mode: 'voice', max_followups: 1, answer_limit_sec: 90 } });
  ok(cr, 201);
  assert.equal(cr.data.interview.mode, 'voice');
  const token = tokenOf(cr.data.link);
  const p = await pub(`public/interviews/${token}`);
  ok(p);
  assert.equal(p.data.mode, 'voice');
  const pc = await pub(`public/interviews/${token}/consent`, { method: 'POST', body: { accept: true } });
  ok(pc);
  p.data = pc.data.questions ? pc.data : (await pub(`public/interviews/${token}`)).data;
  const q1 = p.data.questions[0];
  // yanlış tip rədd edilir
  const bad = new FormData();
  bad.append('question_id', q1.id);
  bad.append('audio', new Blob(['x'], { type: 'application/pdf' }), 'a.pdf');
  const br = await pub(`public/interviews/${token}/media`, { method: 'POST', form: bad });
  assert.ok(br.status >= 400);
  for (const q of p.data.questions) {
    const fd = new FormData();
    fd.append('question_id', q.id);
    fd.append('duration_sec', '12');
    fd.append('audio', new Blob([new Uint8Array(2048)], { type: 'audio/webm' }), 'a.webm');
    const r = await pub(`public/interviews/${token}/media`, { method: 'POST', form: fd });
    ok(r);
  }
  const after1 = await pub(`public/interviews/${token}`);
  assert.ok(after1.data.questions.length >= p.data.questions.length);
  // follow-up suallarına da cavab
  for (const q of after1.data.questions.filter((x) => x.followup)) {
    const fd = new FormData();
    fd.append('question_id', q.id);
    fd.append('audio', new Blob([new Uint8Array(1024)], { type: 'audio/webm' }), 'f.webm');
    ok(await pub(`public/interviews/${token}/media`, { method: 'POST', form: fd }));
  }
  const sub = await pub(`public/interviews/${token}/submit`, { method: 'POST', body: {} });
  ok(sub);
  const ivd = await call(`interviews/${cr.data.interview.id}`);
  ok(ivd);
  assert.ok(ivd.data.media.length >= 2, 'media siyahısı');
  const m = await fetch(`${BASE}interviews/${cr.data.interview.id}/media/${ivd.data.media[0].id}`, { headers: { cookie, range: 'bytes=0-99' } });
  assert.equal(m.status, 206);
  const anon = await fetch(`${BASE}interviews/${cr.data.interview.id}/media/${ivd.data.media[0].id}`);
  assert.equal(anon.status, 401, 'media sessiyasız verilməməlidir');

  // ləğv: razılıq verilməyibsə kredit qaytarılır
  const before = (await call('me')).data.company.credits;
  const c2 = await call('interviews', { method: 'POST', body: { candidate_id: candidateId, vacancy_id: vacancyId, question_set_id: qs.data.id, mode: 'video' } });
  ok(c2, 201);
  const mid = (await call('me')).data.company.credits;
  assert.ok(mid < before);
  const cancel = await call(`interviews/${c2.data.interview.id}/cancel`, { method: 'POST', body: {} });
  ok(cancel);
  assert.equal((await call('me')).data.company.credits, before);
});

test('psixometrik test: kitabxana, dəvət, vaxtlı icra, nəticə və müqayisə', async () => {
  const tests = await call('assessments/tests');
  ok(tests);
  assert.ok(tests.data.length >= 3, 'kitabxana testləri');
  const lib = tests.data.find((t) => t.source === 'library');
  const inv = await call('assessments/invites', { method: 'POST', body: { test_id: lib.id, candidate_id: candidateId, vacancy_id: vacancyId } });
  ok(inv, 201);
  const token = tokenOf(inv.data.link);
  const p0 = await pub(`public/tests/${token}`);
  ok(p0);
  assert.equal(p0.data.items, undefined, 'başlamadan suallar göstərilmir');
  ok(await pub(`public/tests/${token}/start`, { method: 'POST', body: { accept: false } }), 400);
  const st = await pub(`public/tests/${token}/start`, { method: 'POST', body: { accept: true } });
  ok(st);
  assert.ok(st.data.items.length > 0);
  const answers = Object.fromEntries(st.data.items.map((it) => [it.id, it.type === 'likert' ? 4 : 0]));
  ok(await pub(`public/tests/${token}/answers`, { method: 'PUT', body: { answers } }));
  ok(await pub(`public/tests/${token}/submit`, { method: 'POST', body: { answers } }));
  const res = await call(`assessments/invites/${inv.data.invite.id}`);
  ok(res);
  assert.equal(res.data.status, 'completed');
  assert.ok(res.data.result && typeof res.data.result.overall === 'number');
  ok(await call(`assessments/tests/${lib.id}/compare`));
  // kitabxana testi redaktə edilə bilməz
  assert.ok((await call(`assessments/tests/${lib.id}`, { method: 'PUT', body: { title: 'x' } })).status >= 400);
  // AI qaralama test
  const g = await call('assessments/tests/generate', { method: 'POST', body: { role: 'Satış meneceri', count: 6 } });
  ok(g);
  assert.equal(g.data.status, 'draft', 'AI testi təsdiqsiz istifadə olunmur');
  assert.ok((await call('assessments/invites', { method: 'POST', body: { test_id: g.data.id, candidate_id: candidateId } })).status >= 400, 'təsdiqlənməmiş testə dəvət olmaz');
  ok(await call(`assessments/tests/${g.data.id}/approve`, { method: 'POST', body: {} }));
});

test('kompetensiya xəritəsi sübutlardan qurulur', async () => {
  const r = await call(`candidates/${candidateId}/competency`, { method: 'POST', body: { vacancy_id: vacancyId } });
  ok(r);
  const latest = await call(`candidates/${candidateId}/competency`);
  ok(latest);
  assert.ok(latest.data);
  ok(await call('competency'));
});

test('əməkhaqqı: zolaq, tövsiyə, büdcə və təklif', async () => {
  assert.ok((await call('salary/bands', { method: 'POST', body: { title: 'Satış meneceri', min: 1000, max: 2000, currency: 'AZN', kind: 'market' } })).status >= 400, 'bazar zolağı mənbəsiz qəbul olunmamalıdır');
  ok(await call('salary/bands', { method: 'POST', body: { title: 'Satış meneceri', min: 1000, max: 2000, currency: 'AZN', kind: 'internal' } }), 201);
  const rec = await call(`salary/recommend?vacancy_id=${vacancyId}&candidate_id=${candidateId}`);
  ok(rec);
  assert.equal(rec.data.available, true);
  ok(await call('salary/explain', { method: 'POST', body: { vacancy_id: vacancyId, candidate_id: candidateId } }));
  ok(await call(`applications/${applicationId}/offer`, { method: 'PUT', body: { amount: 1500, currency: 'AZN' } }));
  ok(await call('salary/budget'));
});

test('referans yoxlaması: namizəd razılığı → referans forması → hesabat', async () => {
  const cr = await call('references', { method: 'POST', body: { candidate_id: candidateId, vacancy_id: vacancyId, referee: { name: 'Rauf Quliyev', email: 'rauf@example.com', company: 'XYZ MMC', relation: 'Rəhbər' }, consent_method: 'candidate_link' } });
  ok(cr, 201);
  const refId = cr.data.reference.id;
  // razılıq olmadan göndərmək olmaz
  assert.ok((await call(`references/${refId}/send`, { method: 'POST', body: {} })).status >= 400);
  const ct = tokenOf(cr.data.candidate_link);
  const cp = await pub(`public/references/${ct}`);
  ok(cp);
  assert.equal(cp.data.role, 'candidate');
  ok(await pub(`public/references/${ct}/candidate`, { method: 'POST', body: { accept: true } }));
  ok(await call(`references/${refId}/tailor`, { method: 'POST', body: {} }));
  const sent = await call(`references/${refId}/send`, { method: 'POST', body: {} });
  ok(sent);
  const rt = tokenOf(sent.data.link);
  const rp = await pub(`public/references/${rt}`);
  assert.equal(rp.data.role, 'referee');
  ok(await pub(`public/references/${rt}/consent`, { method: 'POST', body: { accept: true } }));
  const qs = (await pub(`public/references/${rt}`)).data.questions;
  ok(await pub(`public/references/${rt}/submit`, { method: 'POST', body: { answers: qs.map((q) => ({ question_id: q.id, answer: 'Çox məsuliyyətli işçi idi, hədəfləri vaxtında icra edirdi.' })) } }));
  let rep;
  for (let i = 0; i < 20; i++) { rep = await call(`references/${refId}`); if (rep.data.report) break; await new Promise((r) => setTimeout(r, 150)); }
  assert.ok(rep.data.report, 'hesabat avtomatik hazırlanmalıdır');
  // HR təsdiqli razılıq: attestation olmadan rədd
  assert.ok((await call('references', { method: 'POST', body: { candidate_id: candidateId, referee: { name: 'A B', email: 'ab@example.com' }, consent_method: 'hr_attested' } })).status >= 400);
});

test('avtomatlaşdırma agenti: qaydalar, əl ilə işə salma, bildirişlər', async () => {
  const g = await call('automation');
  ok(g);
  const ruleKey = Object.keys(g.data.rules || g.data).find((k) => k === 'stale_alerts') || 'stale_alerts';
  ok(await call(`automation/rules/${ruleKey}`, { method: 'PUT', body: { enabled: true } }));
  ok(await call('automation/run', { method: 'POST', body: {} }));
  ok(await call('notifications'));
  ok(await call('notifications/read', { method: 'POST', body: {} }));
  ok(await call('automation/pause', { method: 'POST', body: { paused: true } }));
});

test('işçi: müraciətdən yaradılır (yalnız hired), onboarding planı və qiymətləndirmə', async () => {
  assert.ok((await call(`employees/from-application/${applicationId}`, { method: 'POST', body: {} })).status >= 400, 'hired olmayan müraciətdən işçi yaradılmır');
  for (const s of ['screened', 'shortlisted', 'interview', 'offer', 'hired']) ok(await call(`applications/${applicationId}/stage`, { method: 'POST', body: { stage: s } }));
  const pend = await call('employees');
  assert.ok(pend.data.hired_pending.length >= 1);
  const e = await call(`employees/from-application/${applicationId}`, { method: 'POST', body: { start_date: '2026-12-01', manager_name: 'Kamran' } });
  ok(e, 201);
  employeeId = e.data.id;
  const ob = await call(`employees/${employeeId}/onboarding`, { method: 'POST', body: { notes: 'CRM sistemi ilə tanışlıq' } });
  ok(ob);
  const emp = await call(`employees/${employeeId}`);
  ok(emp);
  ok(await call(`employees/${employeeId}/onboarding/evaluate`, { method: 'POST', body: { manager_notes: 'İlk həftə yaxşı keçdi' } }));
  ok(await call('employees/onboarding'));
});

test('təlim: material, bilik testi, işçi tərəfindən icra, inkişaf planı', async () => {
  const m = await call('training/materials', { method: 'POST', body: { title: 'CRM əsasları', topic: 'CRM', level: 'başlanğıc', content: 'CRM sistemində müştəri kartı yaradılır, hər əlaqə qeyd edilir, satış mərhələləri izlənir. '.repeat(5) } });
  ok(m, 201);
  const gm = await call('training/materials/generate', { method: 'POST', body: { topic: 'B2B danışıqlar' } });
  ok(gm);
  const kt = await call(`training/materials/${m.data.id}/test`, { method: 'POST', body: { count: 4 } });
  ok(kt);
  const testId = kt.data.id;
  {
    const items = [{ id: 'q1', q: 'CRM-də nə yaradılır?', options: ['Müştəri kartı', 'Faktura'], answer: 0 }, { id: 'q2', q: 'Nə izlənir?', options: ['Hava', 'Satış mərhələləri'], answer: 1 }];
    ok(await call(`training/tests/${testId}`, { method: 'PUT', body: { items, pass_score: 50, approve: true } }));
    const as = await call(`training/tests/${testId}/assign`, { method: 'POST', body: { employee_id: employeeId } });
    ok(as, 201);
    const tk = tokenOf(as.data.link);
    ok(await pub(`public/knowledge/${tk}`));
    const st = await pub(`public/knowledge/${tk}/start`, { method: 'POST', body: {} });
    ok(st);
    const ans = Object.fromEntries(st.data.items.map((it) => [it.id, it.options.findIndex((o) => o === 'Müştəri kartı' || o === 'Satış mərhələləri')]));
    const sub = await pub(`public/knowledge/${tk}/submit`, { method: 'POST', body: { answers: ans } });
    ok(sub);
    assert.equal(sub.data.score, 100);
    assert.equal(sub.data.passed, true);
  }
  const plan = await call(`employees/${employeeId}/training-plan`, { method: 'POST', body: { focus: 'Danışıq bacarıqları' } });
  ok(plan);
  if (plan.data.items?.length) ok(await call(`training/plans/${plan.data.id}/items/${plan.data.items[0].id}`, { method: 'PUT', body: { status: 'done' } }));
  ok(await call('training'));
  ok(await call(`employees/${employeeId}/training`));
});

test('performans: məqsəd/KPI, təhlil, komanda hesabatı', async () => {
  assert.ok((await call(`employees/${employeeId}/performance/analyze`, { method: 'POST', body: {} })).status === 409, 'məlumatsız təhlil edilmir');
  const g = await call(`employees/${employeeId}/goals`, { method: 'POST', body: { title: 'Rüblük satış', kpi: 'Satış həcmi', target: 100000, actual: 85000, unit: 'AZN', weight: 2 } });
  ok(g);
  assert.equal(g.data[0].attainment, 85);
  ok(await call(`employees/${employeeId}/goals`, { method: 'POST', body: { title: 'Gecikmələr', target: 5, actual: 10, direction: 'down' } }));
  const perf = await call(`employees/${employeeId}/performance`);
  assert.equal(perf.data.kpi.measured, 2);
  const a = await call(`employees/${employeeId}/performance/analyze`, { method: 'POST', body: { period: '2026 Q4' } });
  ok(a);
  assert.ok(a.data.analysis.summary);
  ok(await call('performance/team'));
});

test('exit interview: anonim cavab, analiz, trendlər (kiçik qrupda gizlənir)', async () => {
  const cr = await call('exit', { method: 'POST', body: { employee_id: employeeId, anonymous: true, department: 'Satış' } });
  ok(cr, 201);
  const tk = tokenOf(cr.data.link);
  const p = await pub(`public/exit/${tk}`);
  ok(p);
  ok(await pub(`public/exit/${tk}/consent`, { method: 'POST', body: { accept: true } }));
  const qs = (await pub(`public/exit/${tk}`)).data.questions;
  const fd = new FormData();
  fd.append('audio', new Blob([new Uint8Array(1024)], { type: 'audio/webm' }), 'e.webm');
  const tr = await pub(`public/exit/${tk}/transcribe`, { method: 'POST', form: fd });
  ok(tr);
  assert.ok(tr.data.transcript);
  const answers = qs.map((q) => ({ question_id: q.id, answer: 'Karyera inkişafı imkanları məhdud idi.' }));
  ok(await pub(`public/exit/${tk}/submit`, { method: 'POST', body: { answers, ratings: { manager: 4, growth: 2 } } }));
  let x;
  for (let i = 0; i < 20; i++) { x = await call(`exit/${cr.data.exit.id}`); if (x.data.status === 'completed' && x.data.analysis) break; await new Promise((r) => setTimeout(r, 150)); }
  assert.equal(x.data.status, 'completed');
  const list = await call('exit');
  const row = list.data.find((r) => r.id === cr.data.exit.id);
  assert.ok(!row.employee_name, 'anonim cavabda ad göstərilmir');
  const t = await call('exit/trends');
  ok(t);
  assert.equal(t.data.responses, 1);
  assert.equal((await call('exit/trends/insights', { method: 'POST', body: {} })).status, 409, '3-dən az cavabda trend təhlili edilmir (anonimlik)');
});

test('karyera köməkçisi və müsahibəyə hazırlıq (kredit limiti ilə)', async () => {
  const cr = await call('career', { method: 'POST', body: { candidate_id: candidateId, target_role: 'Satış rəhbəri', credit_cap: 12 } });
  ok(cr, 201);
  const tk = tokenOf(cr.data.link);
  ok(await pub(`public/career/${tk}`));
  assert.ok((await pub(`public/career/${tk}/analyze`, { method: 'POST', body: {} })).status >= 400, 'razılıqsız işləmir');
  ok(await pub(`public/career/${tk}/consent`, { method: 'POST', body: { accept: true, matching: false } }));
  ok(await pub(`public/career/${tk}/analyze`, { method: 'POST', body: { role: 'Satış rəhbəri' } }));
  ok(await pub(`public/career/${tk}/rewrite`, { method: 'POST', body: { role: 'Satış rəhbəri' } }));
  const prep = await pub(`public/career/${tk}/prep`, { method: 'POST', body: { role: 'Satış rəhbəri', count: 3 } });
  ok(prep);
  const fin = await pub(`public/career/${tk}/prep/${prep.data.id}/finish`, { method: 'POST', body: { answers: prep.data.questions.map((q) => ({ question_id: q.id, answer: 'Komandamla birlikdə planı 120% icra etdik.' })) } });
  ok(fin);
  assert.ok(fin.data.feedback);
  // limit: 12 vahid — 2+3+1+2 = 8 istifadə olunub, plan (3) keçir, sonrakı rewrite (3) limiti aşır
  ok(await pub(`public/career/${tk}/plan`, { method: 'POST', body: { goal: 'Satış rəhbəri olmaq' } }));
  const over = await pub(`public/career/${tk}/rewrite`, { method: 'POST', body: {} });
  assert.ok(over.status >= 400, 'kredit limiti aşılmamalıdır');
  ok(await call(`career/${cr.data.career_link.id}/revoke`, { method: 'POST', body: {} }));
  assert.ok((await pub(`public/career/${tk}`)).status >= 400);
});

test('risk monitoru və AI şərhi', async () => {
  const r = await call('risk');
  ok(r);
  assert.ok(['low', 'medium', 'high'].includes(r.data.level));
  assert.ok(Array.isArray(r.data.funnel));
  const i = await call('risk/insights', { method: 'POST', body: {} });
  ok(i);
  assert.ok(i.data.insights);
});

test('token səhifələri portal.html qaytarır', async () => {
  for (const k of ['t', 'k', 'r', 'e', 'c']) {
    const r = await fetch(`${ROOT}${k}/abc123`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /portal/i);
  }
});

test('test (demo) məlumatları: yaratma, test göndərmə, silmə', async () => {
  assert.equal((await call('demo')).data.active, false);
  const before = (await call('candidates')).data.length;
  const s = await call('demo', { method: 'POST' });
  ok(s);
  assert.deepEqual(s.data.counts, { candidate: 8, employee: 3, vacancy: 3 });
  assert.equal((await call('demo', { method: 'POST' })).status, 409);
  const cands = (await call('candidates')).data;
  assert.equal(cands.length, before + 8);
  const demoCand = cands.find((c) => c.source === 'demo');
  assert.ok(demoCand.email.endsWith('@example.com'));
  // Demo namizədə psixometrik test göndərmək mümkündür
  const tst = (await call('assessments/tests')).data.find((t) => t.status === 'approved');
  const inv = await call('assessments/invites', { method: 'POST', body: { test_id: tst.id, candidate_id: demoCand.id } });
  ok(inv, 201);
  // Silmə yalnız demo qeydlərinə toxunur
  const d = await call('demo', { method: 'DELETE' });
  ok(d);
  assert.equal(d.data.removed, 14);
  assert.equal((await call('candidates')).data.length, before);
  ok(await call(`candidates/${candidateId}`));
  assert.equal((await call('demo')).data.active, false);
});

test('toplu CV: paralel emal, sıra qorunur, eyni yükləmədə təkrar fayl', async () => {
  const fd = new FormData();
  const names = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'];
  names.forEach((n, i) => fd.append('files', new Blob([i === 4 ? `${CV}\nVariant 0` : `${CV}\nVariant ${i}`], { type: 'text/plain' }), n));
  fd.append('vacancy_id', vacancyId);
  fd.append('consent_processing', 'true');
  const r = await call('candidates/upload', { method: 'POST', form: fd });
  ok(r);
  assert.deepEqual(r.data.results.map((x) => x.file), names);
  assert.equal(r.data.results.filter((x) => x.ok).length, 4);
  assert.match(r.data.results[4].error, /təkrarlanır/);
});

test('statik fayllar: ETag/304, gzip, açıq tanıtım səhifəsi və qiymətlər', async () => {
  const css = await fetch(`${ROOT}assets/reedup.css`);
  assert.equal(css.status, 200);
  assert.equal(css.headers.get('cache-control'), 'no-cache');
  const etag = css.headers.get('etag');
  assert.ok(etag);
  assert.equal((await fetch(`${ROOT}assets/reedup.css`, { headers: { 'if-none-match': etag } })).status, 304);
  const js = await fetch(`${ROOT}assets/app.js`);
  assert.equal(js.headers.get('content-encoding'), 'gzip');
  assert.match(await js.text(), /function boot/); // fetch gzip-i özü açır
  const w = await fetch(`${ROOT}welcome`);
  assert.equal(w.status, 200);
  const landing = await w.text();
  assert.match(landing, /assets\/landing\.js/);
  assert.match(landing, /assets\/brand\/reedup-mark\.svg/);
  const logo = await fetch(`${ROOT}assets/brand/reedup-mark.svg`);
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/svg+xml');
  assert.match(await logo.text(), /<svg/);
  const p = await pub('pricing');
  ok(p);
  assert.equal(p.data.credit_costs.cv_score, 1);
  assert.equal(p.data.signup_bonus, 2000);
});

test('viewer P2/P3 yazma əməliyyatlarını edə bilmir', async () => {
  ok(await call('team', { method: 'POST', body: { name: 'Baxan', email: 'viewer@p2.az', password: 'sifre12345', role: 'viewer' } }), 201);
  ok(await call('auth/logout', { method: 'POST' }));
  cookie = '';
  ok(await call('auth/login', { method: 'POST', body: { email: 'viewer@p2.az', password: 'sifre12345' } }));
  assert.equal((await call('employees', { method: 'POST', body: { full_name: 'X' } })).status, 403);
  assert.equal((await call('exit', { method: 'POST', body: {} })).status, 403);
  ok(await call('risk'));
});
