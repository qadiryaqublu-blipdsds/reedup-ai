// Gələn məktublar: poçt qutusunu IMAP ilə vaxtaşırı oxuyur, namizəd cavablarını yazışmaya bağlayır və HR-a canlı bildiriş göndərir.
// Əlavə paket tələb etmir (node:tls) — cPanel-də "npm install" lazım deyil.
import tls from 'node:tls';
import net from 'node:net';
import { config } from '../config.js';
import { one, all, run, id, notify } from '../db.js';
import { publish } from '../events.js';
import { addrOf, imapConfigured } from './email.js';

// ---------- Minimal IMAP müştərisi ----------
class Imap {
  constructor({ host, port, rejectUnauthorized, timeoutMs = 30000 }) {
    this.opts = { host, port, servername: host, rejectUnauthorized };
    this.timeoutMs = timeoutMs;
    this.buf = Buffer.alloc(0);
    this.n = 0;
    this.cur = null;
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.cur = { tag: null, untagged: [], resolve, reject };
      // secure=false yalnız avtomatik testlər üçündür (şifrəsiz yerli server)
      this.sock = config.imap.secure ? tls.connect(this.opts) : net.connect({ host: this.opts.host, port: this.opts.port });
      this.sock.setTimeout(this.timeoutMs, () => this.sock.destroy(new Error('IMAP vaxt limiti')));
      this.sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.drain(); });
      this.sock.on('error', (e) => { this.cur?.reject(e); this.cur = null; });
      this.sock.on('close', () => { this.cur?.reject(new Error('IMAP bağlantısı kəsildi')); this.cur = null; });
    });
  }
  drain() {
    for (;;) {
      let off = 0;
      const parts = [];
      for (;;) {
        const nl = this.buf.indexOf('\r\n', off);
        if (nl < 0) return;
        const text = this.buf.toString('latin1', off, nl);
        const m = text.match(/\{(\d+)\}$/);
        if (m) {
          const start = nl + 2;
          const len = Number(m[1]);
          if (this.buf.length < start + len) return;
          parts.push({ text, literal: this.buf.subarray(start, start + len) });
          off = start + len;
          continue;
        }
        parts.push({ text });
        off = nl + 2;
        break;
      }
      this.buf = this.buf.subarray(off);
      this.onResponse(parts);
    }
  }
  onResponse(parts) {
    const first = parts[0].text;
    const c = this.cur;
    if (!c) return;
    if (c.tag === null && first.startsWith('* ')) { // salamlama
      this.cur = null;
      return /^\* (OK|PREAUTH)/i.test(first) ? c.resolve(first) : c.reject(new Error(`IMAP: ${first}`));
    }
    if (c.tag && first.startsWith(c.tag + ' ')) {
      this.cur = null;
      const ok = /^\S+ OK/i.test(first);
      return ok ? c.resolve({ untagged: c.untagged, status: first }) : c.reject(Object.assign(new Error(first.replace(/^\S+ /, '')), { imap: true }));
    }
    c.untagged.push(parts);
  }
  cmd(text) {
    return new Promise((resolve, reject) => {
      const tag = `A${++this.n}`;
      this.cur = { tag, untagged: [], resolve, reject };
      this.sock.write(`${tag} ${text}\r\n`);
    });
  }
  close() { try { this.sock?.write(`A${++this.n} LOGOUT\r\n`); this.sock?.end(); } catch { /* ignore */ } }
}
const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// ---------- MIME təhlili (latin1 sətri = baytlar 1:1) ----------
function decodeBytes(bytes, charset = 'utf-8') {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  try { return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}
const bytesOf = (latin) => Buffer.from(latin, 'latin1');
function qpDecode(latin) {
  const s = latin.replace(/=\r?\n/g, '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else out.push(s.charCodeAt(i) & 0xff);
  }
  return Buffer.from(out);
}
// =?utf-8?B?...?= və =?utf-8?Q?...?= başlıq sözləri
export function decodeWords(s) {
  return String(s || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, cs, enc, txt) => {
    const bytes = /b/i.test(enc) ? Buffer.from(txt, 'base64') : qpDecode(txt.replace(/_/g, ' '));
    return decodeBytes(bytes, cs.split('*')[0]);
  });
}
function headerText(latin) {
  // RFC 6532: başlıqlarda birbaşa UTF-8 ola bilər
  const b = bytesOf(latin);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return latin; }
}
function parseHeaders(latin) {
  const h = {};
  for (const line of headerText(latin).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    if (!(k in h)) h[k] = line.slice(i + 1).trim();
  }
  return h;
}
const param = (v, name) => (String(v || '').match(new RegExp(`${name}\\*?=\\s*"?([^";]+)"?`, 'i')) || [])[1];
function splitEntity(latin) {
  const m = latin.match(/\r?\n\r?\n/);
  if (!m) return { head: latin, body: '' };
  return { head: latin.slice(0, m.index), body: latin.slice(m.index + m[0].length) };
}
function walk(latin, out, depth = 0) {
  const { head, body } = splitEntity(latin);
  const h = parseHeaders(head);
  const ct = (h['content-type'] || 'text/plain').toLowerCase();
  if (ct.startsWith('multipart/') && depth < 6) {
    const boundary = param(h['content-type'], 'boundary');
    if (!boundary) return h;
    const chunks = body.split(`--${boundary}`).slice(1);
    for (const ch of chunks) {
      if (ch.startsWith('--')) break;
      walk(ch.replace(/^\r?\n/, ''), out, depth + 1);
    }
    return h;
  }
  const disp = (h['content-disposition'] || '').toLowerCase();
  if (disp.startsWith('attachment')) { out.attachments++; return h; }
  const cte = (h['content-transfer-encoding'] || '').toLowerCase();
  const raw = cte === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64') : cte === 'quoted-printable' ? qpDecode(body) : bytesOf(body);
  const text = decodeBytes(raw, param(h['content-type'], 'charset'));
  if (ct.startsWith('text/plain') && out.text == null) out.text = text;
  else if (ct.startsWith('text/html') && out.html == null) out.html = text;
  else if (ct.startsWith('message/') || ct.startsWith('text/rfc822-headers')) out.dsn = (out.dsn || '') + text;
  else if (!ct.startsWith('text/')) out.attachments++;
  return h;
}
export const htmlToText = (html) => String(html || '')
  .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// Cavabdan sitat hissəsini kəsir ("... yazdı:", "On ... wrote:", "> ...")
export function stripQuoted(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const cut = lines.findIndex((l, i) => /^\s*(On .+wrote:|.+ (yazdı|yazıb|написал\(а\)|пишет):\s*$|-{2,}\s*(Original Message|Forwarded message|Исходное сообщение)|From: .+@)/i.test(l)
    || (/^\s*>/.test(l) && lines.slice(i).filter((x) => x.trim()).every((x) => /^\s*>/.test(x))));
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).join('\n').trim();
  return kept || String(text || '').trim();
}

export function parseMessage(buf) {
  const latin = Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf);
  const out = { text: null, html: null, dsn: null, attachments: 0 };
  const h = walk(latin, out);
  const full = out.text ?? htmlToText(out.html) ?? '';
  const ids = (v) => (String(v || '').match(/<[^>]+>/g) || []);
  return {
    from: addrOf(decodeWords(h.from)), fromName: decodeWords(h.from).replace(/<[^>]*>/, '').replace(/"/g, '').trim(),
    to: decodeWords(h.to), subject: decodeWords(h.subject).slice(0, 300), date: h.date,
    messageId: ids(h['message-id'])[0] || null, inReplyTo: ids(h['in-reply-to'])[0] || null, references: ids(h.references),
    autoSubmitted: /auto-(replied|generated)/i.test(h['auto-submitted'] || '') || /^(bulk|junk|list)$/i.test(h.precedence || ''),
    body: stripQuoted(full).slice(0, 20000), fullText: full, dsn: out.dsn, attachments: out.attachments,
  };
}

// ---------- Gələn məktubu yazışmaya bağlamaq ----------
const isBounce = (m) => /mailer-daemon|postmaster/i.test(m.from) || !!m.dsn;

export function ingestMessage(m) {
  // 1) Geri qayıdan (çatdırılmayan) məktub: göndərilmişi "uğursuz" kimi işarələ
  if (isBounce(m)) {
    const refs = [...new Set([...(m.references || []), ...(String(m.fullText + (m.dsn || '')).match(/<[0-9a-f]{24}@[^>\s]+>/g) || [])])];
    for (const ref of refs) {
      const e = one("SELECT id, company_id, to_addr, candidate_id FROM emails WHERE message_id = ? AND direction = 'out'", ref);
      if (!e) continue;
      run("UPDATE emails SET status = 'failed', error = ? WHERE id = ?", 'Çatdırılmadı: ünvan mövcud deyil və ya qutu doludur', e.id);
      notify(e.company_id, { kind: 'email_bounce', title: `Məktub çatdırılmadı: ${e.to_addr}`, body: 'Ünvanı yoxlayın', link: e.candidate_id ? `#/candidates/${e.candidate_id}` : '#/inbox', dedupeKey: `bounce:${e.id}` });
      publish(e.company_id, 'email', { id: e.id, direction: 'out', status: 'failed' });
      return { bounced: 1, stored: 0 };
    }
    return { bounced: 0, stored: 0 };
  }
  if (!m.from || m.autoSubmitted) return { stored: 0 };
  // 2) Hədəf şirkət(lər): əvvəlcə yazışma zənciri (In-Reply-To/References), sonra göndərənin ünvanı
  const targets = [];
  for (const ref of [m.inReplyTo, ...(m.references || [])].filter(Boolean)) {
    const e = one('SELECT company_id, candidate_id, related FROM emails WHERE message_id = ?', ref);
    if (e) { targets.push({ companyId: e.company_id, candidateId: e.candidate_id, related: e.related }); break; }
  }
  if (!targets.length) {
    for (const c of all('SELECT id, company_id FROM candidates WHERE lower(email) = ? ORDER BY created_at DESC LIMIT 5', m.from)) {
      if (!targets.some((t) => t.companyId === c.company_id)) targets.push({ companyId: c.company_id, candidateId: c.id, related: null });
    }
  }
  let stored = 0;
  for (const t of targets) {
    if (m.messageId && one("SELECT 1 FROM emails WHERE company_id = ? AND message_id = ? AND direction = 'in'", t.companyId, m.messageId)) continue;
    const eid = id('em');
    run("INSERT INTO emails (id, company_id, direction, candidate_id, related, from_addr, to_addr, subject, body, message_id, in_reply_to, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,'received')",
      eid, t.companyId, 'in', t.candidateId, t.related, m.from, addrOf(m.to), m.subject || '(mövzusuz)', m.body + (m.attachments ? `\n\n[${m.attachments} qoşma — poçt qutusunda baxın]` : ''), m.messageId, m.inReplyTo);
    const name = t.candidateId ? one('SELECT full_name FROM candidates WHERE id = ?', t.candidateId)?.full_name : null;
    notify(t.companyId, {
      kind: 'email_in', title: `Yeni məktub: ${name || m.fromName || m.from}`, body: m.subject || m.body.slice(0, 140),
      link: t.candidateId ? `#/candidates/${t.candidateId}` : '#/inbox', dedupeKey: `mail:${eid}`,
    });
    publish(t.companyId, 'email', { id: eid, direction: 'in', candidate_id: t.candidateId });
    stored++;
  }
  return { stored, unmatched: targets.length ? 0 : 1 };
}

// ---------- Sorğu dövrü ----------
const getState = (k) => { const r = one('SELECT value FROM kv_state WHERE key = ?', k); try { return r ? JSON.parse(r.value) : null; } catch { return null; } };
const setState = (k, v) => run("INSERT INTO kv_state (key, value, updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", k, JSON.stringify(v));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const imapDate = (d) => `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;

let running = false;
export async function pollMailbox({ max = 25 } = {}) {
  if (!imapConfigured()) return { ok: false, error: 'IMAP qurulmayıb' };
  if (running) return { ok: false, error: 'Artıq yoxlanılır' };
  running = true;
  const c = new Imap({ host: config.imap.host, port: config.imap.port, rejectUnauthorized: config.imap.rejectUnauthorized });
  const res = { ok: true, fetched: 0, stored: 0, bounced: 0, unmatched: 0 };
  try {
    await c.connect();
    await c.cmd(`LOGIN ${q(config.imap.user)} ${q(config.imap.pass)}`);
    const sel = await c.cmd(`SELECT ${q(config.imap.mailbox)}`);
    const uidValidity = Number(sel.untagged.map((p) => p[0].text.match(/UIDVALIDITY (\d+)/i)?.[1]).find(Boolean) || 0);
    let st = getState('imap_cursor');
    let search;
    if (!st || st.uidValidity !== uidValidity) {
      // İlk qoşulma: yalnız son 2 günün məktubları (köhnə arxiv idxal olunmur)
      st = { uidValidity, lastUid: 0 };
      search = `UID SEARCH SINCE ${imapDate(new Date(Date.now() - 2 * 864e5))}`;
    } else search = `UID SEARCH UID ${st.lastUid + 1}:*`;
    const s = await c.cmd(search);
    const uids = s.untagged.flatMap((p) => (p[0].text.match(/^\* SEARCH(.*)$/i)?.[1] || '').trim().split(/\s+/)).map(Number).filter((u) => u > st.lastUid).sort((a, b) => a - b).slice(0, max);
    for (const uid of uids) {
      const f = await c.cmd(`UID FETCH ${uid} (BODY.PEEK[]<0.3000000>)`);
      const lit = f.untagged.flatMap((p) => p).find((x) => x.literal)?.literal;
      if (lit) {
        res.fetched++;
        try {
          const out = ingestMessage(parseMessage(lit));
          res.stored += out.stored || 0; res.bounced += out.bounced || 0; res.unmatched += out.unmatched || 0;
        } catch (e) { console.error('Məktub emal olunmadı:', e.message); }
      }
      st.lastUid = uid;
      setState('imap_cursor', st);
    }
    setState('imap_cursor', st);
  } catch (e) {
    res.ok = false;
    res.error = e.imap ? `IMAP: ${e.message}` : /AUTHENTICATIONFAILED|LOGIN|credentials/i.test(e.message) ? 'IMAP girişi uğursuz: istifadəçi adı və ya şifrə yanlışdır' : `IMAP: ${e.message}`;
  } finally {
    c.close();
    running = false;
  }
  setState('imap_status', { ...res, at: new Date().toISOString() });
  return res;
}

let timer = null;
export function startMailbox() {
  if (!imapConfigured() || timer) return;
  const every = Math.max(30, config.imap.intervalSec) * 1000;
  const tick = () => pollMailbox().catch((e) => console.error('IMAP:', e.message));
  setTimeout(tick, 15000);
  timer = setInterval(tick, every);
  timer.unref?.();
}
