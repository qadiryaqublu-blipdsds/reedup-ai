// E-poçt inteqrasiya testi: saxta SMTP server (test prosesində) + real HTTP server + mock AI.
// Yoxlanılır: göndərmə və jurnal, yazışma zənciri, DEMO ünvan bloku, şifrə bərpası, komanda dəvəti, canlı (SSE) hadisələr.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PORT = 21000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}/ai/api/`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reedup-mail-test-'));
let proc;
let smtp;
let cookie = '';
const inbox = []; // saxta SMTP-nin qəbul etdiyi məktublar

// Minimal SMTP server (AUTH və STARTTLS olmadan)
function startSmtp() {
  return new Promise((resolve) => {
    smtp = net.createServer((sock) => {
      let buf = '';
      let data = null;
      let rcpt = [];
      sock.write('220 test ESMTP\r\n');
      sock.on('data', (d) => {
        buf += d.toString('latin1');
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          if (data !== null) {
            const end = buf.indexOf('\r\n.\r\n');
            if (end < 0) return;
            data += buf.slice(0, end);
            buf = buf.slice(end + 5);
            inbox.push({ rcpt, raw: Buffer.from(data, 'latin1').toString('utf8') });
            data = null; rcpt = [];
            sock.write('250 OK queued\r\n');
            continue;
          }
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const cmd = line.slice(0, 4).toUpperCase();
          if (cmd === 'EHLO') sock.write('250-test\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n');
          else if (cmd === 'HELO') sock.write('250 test\r\n');
          else if (cmd === 'MAIL') sock.write('250 OK\r\n');
          else if (cmd === 'RCPT') { rcpt.push(line.match(/<([^>]+)>/)?.[1]); sock.write('250 OK\r\n'); }
          else if (cmd === 'DATA') { data = ''; sock.write('354 go\r\n'); }
          else if (cmd === 'RSET' || cmd === 'NOOP') sock.write('250 OK\r\n');
          else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
          else sock.write('502 no\r\n');
        }
      });
      sock.on('error', () => {});
    }).listen(0, '127.0.0.1', () => resolve(smtp.address().port));
  });
}

async function call(p, { method = 'GET', body, form, auth = true, useCookie } = {}) {
  const h = auth ? { cookie: useCookie ?? cookie } : {};
  let b;
  if (form) b = form;
  else if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const r = await fetch(BASE + p, { method, body: b, headers: h });
  const sc = r.headers.get('set-cookie');
  if (auth && sc && useCookie === undefined) cookie = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
}
const ok = (r, s = 200) => assert.equal(r.status, s, JSON.stringify(r.data).slice(0, 400));
const waitFor = async (fn, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } return fn(); };

before(async () => {
  const smtpPort = await startSmtp();
  proc = spawn(process.execPath, ['server/index.js'], {
    env: {
      ...process.env, NODE_ENV: 'test', PORT: String(PORT), BASE_PATH: '/ai', DATA_DIR: dataDir, AI_PROVIDER: 'mock', JWT_SECRET: 'z'.repeat(40),
      PUBLIC_URL: `http://127.0.0.1:${PORT}`, SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_USER: '', SMTP_PASS: '',
      SMTP_FROM: 'Reedup Test <hr@reedup-test.az>', SMTP_REPLY_TO: 'inbox@reedup-test.az', IMAP_HOST: '', CREDITS_SIGNUP_BONUS: '500',
    },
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
  smtp?.close();
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows fayl kilidi */ }
});

let candidateId;
test('e-poçt: namizədə göndərmə, HTML + mətn, Reply-To, jurnal və yazışma zənciri', async () => {
  ok(await call('auth/register', { method: 'POST', body: { company: 'Poçt MMC', name: 'Aynur HR', email: 'owner@poct-test.az', password: 'sifre12345' } }), 201);
  const me = await call('me');
  assert.equal(me.data.smtp, true);
  const fd = new FormData();
  fd.append('files', new Blob(['Aysel Məmmədova\naysel@namized-test.az  +994 50 111 22 33\nMühasib — 4 il təcrübə. 1C, Excel.'], { type: 'text/plain' }), 'aysel.txt');
  fd.append('consent_processing', 'true');
  const up = await call('candidates/upload', { method: 'POST', form: fd });
  ok(up);
  candidateId = up.data.results[0].candidate_id;

  const s1 = await call('email/send', { method: 'POST', body: { candidate_id: candidateId, subject: 'Müsahibəyə dəvət', body: 'Salam, Aysel!\n\nLink: https://ai.jobia.az/i/abc\n\nHörmətlə' } });
  ok(s1);
  const m1 = await waitFor(() => inbox[0]);
  assert.deepEqual(m1.rcpt, ['aysel@namized-test.az']);
  assert.match(m1.raw, /Reply-To: inbox@reedup-test\.az/i);
  assert.match(m1.raw, /text\/html/);
  assert.match(m1.raw, /text\/plain/);
  assert.ok(m1.raw.includes(s1.data.message_id));

  const s2 = await call('email/send', { method: 'POST', body: { candidate_id: candidateId, subject: 'Xatırlatma', body: 'Dəvəti xatırladırıq.' } });
  ok(s2);
  const m2 = await waitFor(() => inbox[1]);
  assert.ok(m2.raw.includes(`In-Reply-To: ${s1.data.message_id}`), 'ikinci məktub birinciyə bağlanmalıdır');

  const list = await call(`emails?candidate_id=${candidateId}`);
  ok(list);
  assert.equal(list.data.items.length, 2);
  assert.ok(list.data.items.every((e) => e.direction === 'out' && e.status === 'sent'));

  // Başqa şirkətin ID-si gövdədə ötürülsə belə nəzərə alınmır
  const draft = await call('email/draft', { method: 'POST', body: { kind: 'rejection', candidate_id: candidateId, companyId: 'co_başqa' } });
  ok(draft);
  assert.ok(draft.data.subject);
});

test('e-poçt: DEMO (example.com) ünvanına göndərilmir, boş mövzu rədd edilir', async () => {
  ok(await call('demo', { method: 'POST' }));
  const demo = (await call('candidates')).data.find((c) => /@example\.com$/.test(c.email || ''));
  assert.ok(demo);
  const r = await call('email/send', { method: 'POST', body: { candidate_id: demo.id, subject: 'Test', body: 'Mətn' } });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'demo_address');
  const r2 = await call('email/send', { method: 'POST', body: { candidate_id: candidateId, subject: ' ', body: 'Mətn' } });
  assert.equal(r2.status, 400);
});

test('e-poçt: test məktubu, status və komanda dəvəti', async () => {
  const n = inbox.length;
  const t = await call('email/test', { method: 'POST' });
  ok(t);
  assert.equal(t.data.to, 'owner@poct-test.az');
  await waitFor(() => inbox.length > n);
  const st = await call('email/status');
  ok(st);
  assert.equal(st.data.smtp, true);
  assert.equal(st.data.imap, false);
  const add = await call('team', { method: 'POST', body: { name: 'Elvin', email: 'elvin@poct-test.az', password: 'sifre12345', role: 'hr' } });
  ok(add, 201);
  assert.equal(add.data.emailed, true);
  const inv = await waitFor(() => inbox.find((m) => m.rcpt.includes('elvin@poct-test.az')));
  assert.ok(inv);
  assert.ok(!inv.raw.includes('sifre12345'), 'şifrə məktubda olmamalıdır');
});

test('şifrə bərpası: link, yeni şifrə, köhnə sessiya etibarsız, link bir dəfəlik', async () => {
  const oldCookie = cookie;
  const n = inbox.length;
  ok(await call('auth/forgot', { method: 'POST', auth: false, body: { email: 'yoxdur@poct-test.az' } }));
  ok(await call('auth/forgot', { method: 'POST', auth: false, body: { email: 'OWNER@poct-test.az' } }));
  const mail = await waitFor(() => inbox.slice(n).find((m) => m.rcpt.includes('owner@poct-test.az')));
  assert.ok(mail, 'bərpa məktubu gəlməlidir');
  assert.equal(inbox.slice(n).filter((m) => m.rcpt.includes('yoxdur@poct-test.az')).length, 0);
  const token = mail.raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=').match(/#reset=([A-Za-z0-9_-]+)/)?.[1];
  assert.ok(token);
  ok(await call('auth/reset', { method: 'POST', body: { token, password: 'yeni-sifre-777' } }));
  assert.equal((await call('me', { useCookie: oldCookie })).status, 401, 'köhnə sessiya bağlanmalıdır');
  ok(await call('me'));
  assert.equal((await call('auth/reset', { method: 'POST', auth: false, body: { token, password: 'basqa-sifre-1' } })).status, 400);
  ok(await call('auth/login', { method: 'POST', body: { email: 'owner@poct-test.az', password: 'yeni-sifre-777' } }));
});

test('canlı hadisələr (SSE): salamlama və oxunmamış sayğacı', async () => {
  const ctrl = new AbortController();
  const r = await fetch(`${BASE}events`, { headers: { cookie }, signal: ctrl.signal });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const reader = r.body.getReader();
  let text = '';
  const readUntil = async (re) => {
    const t = Date.now();
    while (!re.test(text) && Date.now() - t < 4000) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    return re.test(text);
  };
  assert.ok(await readUntil(/event: hello\ndata: \{"unread":\d+/));
  ok(await call('notifications/read', { method: 'POST', body: {} }));
  assert.ok(await readUntil(/event: unread\ndata: \{"unread":0\}/));
  ctrl.abort();
});
