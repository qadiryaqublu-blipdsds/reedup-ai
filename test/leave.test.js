// Məzuniyyət: HR paneli (qalıq, qeyd, ayarlar), işçinin şəxsi linki (/m/:token) və sorğu axını.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = 19000 + Math.floor(Math.random() * 1000);
const ROOT = `http://127.0.0.1:${PORT}/ai/`;
const BASE = `${ROOT}api/`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reedup-leave-test-'));
let proc;
let cookie = '';

async function call(p, { method = 'GET', body, anon = false } = {}) {
  const h = anon ? {} : { cookie };
  let b;
  if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const r = await fetch(BASE + p, { method, body: b, headers: h });
  const sc = r.headers.get('set-cookie');
  if (sc && !anon) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json().catch(() => null) };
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
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* müvəqqəti qovluq */ }
});

const today = new Date(Date.now() + 4 * 3600 * 1000).toISOString().slice(0, 10);
const YEAR = Number(today.slice(0, 4));
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const emp = (data, id) => data.employees.find((e) => e.id === id);

let empId, newEmpId, token;

test('HR: qalıq hesablanır, qeyd və ayarlar', async () => {
  assert.equal((await call('auth/register', { method: 'POST', body: { company: 'Məzuniyyət MMC', name: 'HR', email: 'hr@leave.az', password: 'sifre12345' } })).status, 201);
  empId = (await call('employees', { method: 'POST', body: { full_name: 'Leyla Əliyeva', position: 'Mühasib', start_date: '2020-03-01' } })).data.id;
  newEmpId = (await call('employees', { method: 'POST', body: { full_name: 'Murad Həsənov', position: 'Satış', start_date: `${YEAR}-07-15` } })).data.id;

  let d = (await call('leave')).data;
  assert.equal(d.default_days, 21);
  assert.equal(emp(d, empId).balance.remaining, 21, 'qalıq yazılmayıbsa yalnız bu ilin hüququ');
  assert.equal(emp(d, newEmpId).balance.entitled, Math.round((21 * 6) / 12), 'il ortasında başlayan: aylara görə');

  // HR keçən illərdən qalığı yazır və 5 günlük məzuniyyət qeyd edir
  const set = await call(`leave/employees/${empId}`, { method: 'PUT', body: { days_per_year: 30, carryover: 4, carryover_year: YEAR } });
  assert.equal(set.status, 200);
  assert.equal(set.data.remaining, 34);
  const start = `${YEAR}-01-10`;
  const rec = await call('leave/records', { method: 'POST', body: { employee_id: empId, type: 'annual', start_date: start, end_date: addDays(start, 4) } });
  assert.equal(rec.status, 201);
  assert.equal(rec.data.days, 5, 'təqvim günü avtomatik hesablanır');
  // Üst-üstə düşən tarix rədd olunur, xəstəlik qalıqdan çıxılmır
  assert.equal((await call('leave/records', { method: 'POST', body: { employee_id: empId, type: 'annual', start_date: addDays(start, 2), end_date: addDays(start, 6) } })).status, 409);
  assert.equal((await call('leave/records', { method: 'POST', body: { employee_id: empId, type: 'sick', start_date: `${YEAR}-02-01`, end_date: `${YEAR}-02-03` } })).status, 201);
  d = (await call('leave')).data;
  assert.equal(emp(d, empId).balance.used, 5);
  assert.equal(emp(d, empId).balance.remaining, 29);
  assert.equal(emp(d, empId).balance.other.sick, 3);
  // Səhv tarix
  assert.equal((await call('leave/records', { method: 'POST', body: { employee_id: empId, type: 'annual', start_date: `${YEAR}-05-10`, end_date: `${YEAR}-05-01` } })).status, 400);
});

test('işçi linki: qalığı görür, sorğu göndərir, HR təsdiqləyir', async () => {
  const link = await call(`leave/employees/${empId}/link`, { method: 'POST' });
  assert.equal(link.status, 201);
  assert.match(link.data.link, /\/ai\/m\/[\w-]+$/);
  token = link.data.link.split('/m/')[1];
  // Səhifənin özü açılır
  const page = await fetch(`${ROOT}m/${token}`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /portal\.js/);

  const pub = await call(`public/leave/${token}`, { anon: true });
  assert.equal(pub.status, 200);
  assert.equal(pub.data.employee.first_name, 'Leyla');
  assert.equal(pub.data.balance.remaining, 29);
  assert.ok(!('carryover_input' in pub.data.employee));

  // Qalıqdan çox sorğu rədd olunur, keçmiş tarix rədd olunur
  const s1 = addDays(today, 10);
  assert.equal((await call(`public/leave/${token}/requests`, { method: 'POST', anon: true, body: { type: 'annual', start_date: s1, end_date: addDays(s1, 40) } })).status, 409);
  assert.equal((await call(`public/leave/${token}/requests`, { method: 'POST', anon: true, body: { type: 'annual', start_date: addDays(today, -3), end_date: today } })).status, 400);
  assert.equal((await call(`public/leave/${token}/requests`, { method: 'POST', anon: true, body: { type: 'sick', start_date: s1, end_date: s1 } })).status, 400, 'işçi xəstəlik növü seçə bilmir');

  const ok = await call(`public/leave/${token}/requests`, { method: 'POST', anon: true, body: { type: 'annual', start_date: s1, end_date: addDays(s1, 2), note: 'səfər' } });
  assert.equal(ok.status, 201);
  const reqY = Number(s1.slice(0, 4));
  if (reqY === YEAR) assert.equal(ok.data.balance.available, 26);
  assert.equal(ok.data.records.find((r) => r.status === 'pending').days, 3);

  // HR paneli: sorğu, bildiriş, təsdiq
  const d = (await call('leave')).data;
  assert.equal(d.pending.length, 1);
  assert.ok((await call('notifications')).data.items.some((n) => n.kind === 'leave_request'), 'HR-a bildiriş gedir');
  const dec = await call(`leave/records/${d.pending[0].id}/decision`, { method: 'POST', body: { status: 'approved' } });
  assert.equal(dec.status, 200);
  const after = (await call(`public/leave/${token}`, { anon: true })).data;
  if (reqY === YEAR) assert.equal(after.balance.remaining, 26);
  assert.equal(after.records.find((r) => r.id === d.pending[0].id).status, 'approved');

  // Yeni link köhnəni ləğv edir; deaktiv link işləmir
  const link2 = await call(`leave/employees/${empId}/link`, { method: 'POST' });
  assert.equal((await call(`public/leave/${token}`, { anon: true })).status, 410);
  token = link2.data.link.split('/m/')[1];
  assert.equal((await call(`public/leave/${token}`, { anon: true })).status, 200);
  await call(`leave/employees/${empId}/link/revoke`, { method: 'POST' });
  assert.equal((await call(`public/leave/${token}`, { anon: true })).status, 410);
  assert.equal((await call('public/leave/yanlis-token', { anon: true })).status, 404);
});

test('işçi silinəndə məzuniyyət qeydləri də silinir; standart gün sayı', async () => {
  assert.equal((await call('leave/settings', { method: 'PUT', body: { default_days: 24 } })).status, 200);
  const d = (await call('leave')).data;
  assert.equal(emp(d, newEmpId).balance.per_year, 24);
  assert.equal(emp(d, empId).balance.per_year, 30, 'fərdi hüquq dəyişmir');
  assert.equal((await call(`employees/${empId}`, { method: 'DELETE' })).status, 200);
  const d2 = (await call('leave')).data;
  assert.ok(!d2.records.some((r) => r.employee_id === empId));
});
