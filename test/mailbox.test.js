// Gələn məktublar: saxta IMAP server + MIME təhlili + yazışmaya bağlama + geri qayıdan məktub. Proses daxilində işləyir.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reedup-imap-test-'));
let server;
let mod; let db; let events;
const MSG_OUT = '<0123456789abcdef01234567@reedup-test.az>';
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const MESSAGES = {
  1: [
    'From: =?UTF-8?B?' + b64('Aysel Məmmədova') + '?= <Aysel@Namized-Test.az>',
    'To: inbox@reedup-test.az',
    'Subject: =?UTF-8?Q?Re:_M=C3=BCsahib=C9=99y=C9=99_d=C9=99v=C9=99t?=',
    'Message-ID: <reply-1@namized-test.az>',
    `In-Reply-To: ${MSG_OUT}`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="XYZ"',
    '',
    '--XYZ',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64('Salam! Çərşənbə axşamı saat 11:00 uyğundur.\n\nHörmətlə, Aysel\n\nOn Tue, HR <hr@reedup-test.az> wrote:\n> Müsahibəyə dəvət edirik'),
    '--XYZ',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Salam!</p>',
    '--XYZ--',
    '',
  ].join('\r\n'),
  2: ['From: spam@başqa-test.az', 'Subject: Reklam', 'Message-ID: <spam-2@x>', '', 'Endirim!'].join('\r\n'),
  3: [
    'From: Mail Delivery System <MAILER-DAEMON@mx.test>', 'Subject: Undelivered Mail Returned to Sender', 'Message-ID: <bounce-3@mx.test>',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="B"', '',
    '--B', 'Content-Type: text/plain', '', 'Delivery failed.', '--B', 'Content-Type: text/rfc822-headers', '',
    'Message-ID: <fedcba9876543210fedcba98@reedup-test.az>', 'To: yoxdur@namized-test.az', '--B--', '',
  ].join('\r\n'),
};

function startImap() {
  return new Promise((resolve) => {
    server = net.createServer((sock) => {
      sock.write('* OK fake IMAP ready\r\n');
      let buf = '';
      sock.on('data', (d) => {
        buf += d.toString('latin1');
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const [tag, ...rest] = line.split(' ');
          const cmd = rest.join(' ');
          if (/^LOGIN /i.test(cmd)) sock.write(cmd.includes('"gizli"') ? `${tag} OK LOGIN completed\r\n` : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
          else if (/^SELECT /i.test(cmd)) sock.write(`* 3 EXISTS\r\n* OK [UIDVALIDITY 777] UIDs valid\r\n* OK [UIDNEXT 4] next\r\n${tag} OK [READ-WRITE] SELECT completed\r\n`);
          else if (/^UID SEARCH SINCE/i.test(cmd)) sock.write(`* SEARCH 1 2 3\r\n${tag} OK SEARCH completed\r\n`);
          else if (/^UID SEARCH UID/i.test(cmd)) sock.write(`* SEARCH 3\r\n${tag} OK SEARCH completed\r\n`);
          else if (/^UID FETCH (\d+)/i.test(cmd)) {
            const uid = Number(cmd.match(/^UID FETCH (\d+)/i)[1]);
            const body = Buffer.from(MESSAGES[uid], 'utf8');
            sock.write(Buffer.concat([Buffer.from(`* ${uid} FETCH (UID ${uid} BODY[]<0> {${body.length}}\r\n`), body, Buffer.from(`)\r\n${tag} OK FETCH completed\r\n`)]));
          } else if (/^LOGOUT/i.test(cmd)) { sock.write(`* BYE\r\n${tag} OK LOGOUT completed\r\n`); sock.end(); }
          else sock.write(`${tag} BAD unknown\r\n`);
        }
      });
      sock.on('error', () => {});
    }).listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

before(async () => {
  const port = await startImap();
  Object.assign(process.env, {
    DATA_DIR: dataDir, NODE_ENV: 'test', AI_PROVIDER: 'mock', IMAP_HOST: '127.0.0.1', IMAP_PORT: String(port), IMAP_SECURE: 'false',
    IMAP_USER: 'inbox@reedup-test.az', IMAP_PASS: 'gizli', SMTP_HOST: '',
  });
  db = await import('../server/db.js');
  events = await import('../server/events.js');
  mod = await import('../server/modules/mailbox.js');
  db.run("INSERT INTO companies (id, name, credits) VALUES ('co_1', 'Poçt MMC', 0)");
  db.run("INSERT INTO candidates (id, company_id, full_name, email, consent_processing) VALUES ('cand_1', 'co_1', 'Aysel Məmmədova', 'aysel@namized-test.az', 1)");
  db.run("INSERT INTO emails (id, company_id, direction, candidate_id, to_addr, subject, body, message_id, status) VALUES ('em_out1', 'co_1', 'out', 'cand_1', 'aysel@namized-test.az', 'Müsahibəyə dəvət', 'Salam', ?, 'sent')", MSG_OUT);
  db.run("INSERT INTO emails (id, company_id, direction, candidate_id, to_addr, subject, body, message_id, status) VALUES ('em_out2', 'co_1', 'out', 'cand_1', 'yoxdur@namized-test.az', 'Dəvət', 'Salam', '<fedcba9876543210fedcba98@reedup-test.az>', 'sent')");
});
after(() => {
  server?.close();
  try { db?.db.close(); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows fayl kilidi */ }
});

test('MIME: başlıq sözləri, base64, sitatın kəsilməsi', () => {
  const m = mod.parseMessage(Buffer.from(MESSAGES[1], 'utf8'));
  assert.equal(m.from, 'aysel@namized-test.az');
  assert.equal(m.fromName, 'Aysel Məmmədova');
  assert.equal(m.subject, 'Re: Müsahibəyə dəvət');
  assert.equal(m.inReplyTo, MSG_OUT);
  assert.match(m.body, /Çərşənbə axşamı saat 11:00/);
  assert.doesNotMatch(m.body, /wrote:|Müsahibəyə dəvət edirik/);
  assert.equal(mod.stripQuoted('Bəli, gələcəm.\n\n12.12.2026 tarixində HR yazdı:\n> sual'), 'Bəli, gələcəm.');
});

test('IMAP: cavab yazışmaya bağlanır, naməlum göndərən atlanır, geri qayıdan məktub işarələnir, canlı hadisə yayılır', async () => {
  const seen = [];
  events.bus.on('evt', (e) => seen.push(e));
  const r = await mod.pollMailbox();
  assert.equal(r.ok, true, r.error);
  assert.equal(r.fetched, 3);
  assert.equal(r.stored, 1);
  assert.equal(r.bounced, 1);
  assert.equal(r.unmatched, 1);
  const inbound = db.all("SELECT * FROM emails WHERE direction = 'in'");
  assert.equal(inbound.length, 1);
  assert.equal(inbound[0].candidate_id, 'cand_1');
  assert.equal(inbound[0].in_reply_to, MSG_OUT);
  assert.equal(db.one("SELECT status FROM emails WHERE id = 'em_out2'").status, 'failed');
  const notes = db.all('SELECT kind, link FROM notifications ORDER BY id');
  assert.deepEqual(notes.map((n) => n.kind).sort(), ['email_bounce', 'email_in']);
  assert.ok(notes.some((n) => n.link === '#/candidates/cand_1'));
  assert.ok(seen.some((e) => e.type === 'notification' && e.companyId === 'co_1'));

  // İkinci yoxlama: kursor yadda saxlanılıb, təkrar idxal yoxdur
  const r2 = await mod.pollMailbox();
  assert.equal(r2.fetched, 0);
  assert.equal(db.all("SELECT 1 FROM emails WHERE direction = 'in'").length, 1);
});
