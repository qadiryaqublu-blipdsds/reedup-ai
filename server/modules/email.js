// E-poçt: AI ilə mətn hazırlama + SMTP ilə göndərmə (yalnız HR təsdiqi ilə çağırılır).
// Hər göndərilən məktub "emails" cədvəlində saxlanılır: namizədin cavabı (IMAP) eyni yazışmaya bağlanır.
import crypto from 'node:crypto';
import { aiCall, AIError } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { config } from '../config.js';
import { one, all, run, id } from '../db.js';

const KINDS = {
  interview_invite: 'Müsahibəyə dəvət',
  rejection: 'Nəzakətli imtina',
  next_stage: 'Növbəti mərhələyə keçid',
  offer_followup: 'Təklif barədə izləmə',
  info_request: 'Əlavə məlumat sorğusu',
};

const EMAIL_SCHEMA = S.obj({ subject: S.str(), body: S.str('Düz mətn, salamlama və imza ilə') });

export async function draftEmail({ companyId, userId, kind, candidateId, vacancyId, notes, link, language = 'az' }) {
  if (!KINDS[kind]) throw new AIError('Naməlum məktub növü', { status: 400 });
  const c = candidateId ? one('SELECT full_name FROM candidates WHERE id = ? AND company_id = ?', candidateId, companyId) : null;
  const v = vacancyId ? one('SELECT title FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, companyId) : null;
  const company = one('SELECT name FROM companies WHERE id = ?', companyId);
  const { data } = await aiCall({
    companyId, userId, service: 'email_draft', tier: 'fast', maxTokens: 2000,
    system: `Sən HR üçün qısa, nəzakətli və peşəkar məktublar yazırsan. Dil: ${language === 'en' ? 'English' : language === 'ru' ? 'Русский' : 'Azərbaycan dili'}. Verilən linki dəyişmədən daxil et. Uydurma tarix və ya şərt yazma.`,
    prompt: `Növ: ${KINDS[kind]}\nŞirkət: ${company?.name}\nNamizəd: ${c?.full_name || 'Hörmətli namizəd'}\nVakansiya: ${v?.title || '—'}\nLink: ${link || '—'}\nƏlavə qeyd: ${notes || '—'}`,
    schema: EMAIL_SCHEMA,
  });
  return data;
}

export const smtpConfigured = () => !!config.smtp.host;
export const imapConfigured = () => !!(config.imap.host && config.imap.user && config.imap.pass);
export const EMAIL_RE = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;

// "Ad <ünvan@domen>" → ünvan@domen
export const addrOf = (s) => (String(s || '').match(/<([^>]+)>/)?.[1] || String(s || '')).trim().toLowerCase();
const fromDomain = () => addrOf(config.smtp.from).split('@')[1] || 'reedup.local';
const replyTo = () => config.smtp.replyTo || (EMAIL_RE.test(config.smtp.user) ? config.smtp.user : undefined);

const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Düz mətndən səliqəli HTML: abzaslar, kliklənən linklər, brend başlıq. Mətn versiyası da göndərilir.
export function renderHtml(body, { company } = {}) {
  const html = escHtml(body)
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" style="color:#00914c;font-weight:600">$1</a>')
    .split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, '<br>')}</p>`).join('');
  return `<!DOCTYPE html><html><body style="margin:0;background:#f3f8f5;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f8f5;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border:1px solid #dce9df;border-radius:16px">
<tr><td style="padding:20px 28px;border-bottom:1px solid #edf3ef;font-weight:800;font-size:18px;color:#0b1b2b">${escHtml(company || 'Reedup')}</td></tr>
<tr><td style="padding:24px 28px;font-size:15px;line-height:1.6">${html}</td></tr>
<tr><td style="padding:14px 28px;border-top:1px solid #edf3ef;font-size:12px;color:#62776a">Bu məktuba birbaşa cavab yaza bilərsiniz.</td></tr>
</table></td></tr></table></body></html>`;
}

let transporter;
async function getTransport() {
  if (transporter) return transporter;
  const nodemailer = (await import('nodemailer')).default;
  transporter = nodemailer.createTransport({
    host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    tls: { rejectUnauthorized: config.smtp.rejectUnauthorized },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
  });
  return transporter;
}
// Testlər üçün: nəqliyyatı əvəz etmək
export function _setTransport(t) { transporter = t; }

function friendlySmtpError(e) {
  const m = String(e?.message || e);
  if (/EAUTH|Invalid login|authentication/i.test(m) || e?.code === 'EAUTH') return 'SMTP girişi uğursuz oldu: istifadəçi adı və ya şifrə yanlışdır';
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ECONNECTION|ESOCKET/i.test(m + e?.code)) return 'SMTP serverinə qoşulmaq olmadı (host/port və ya hostinqin SMTP bloku)';
  if (/certificate|self.signed/i.test(m)) return 'SMTP sertifikatı yoxlanmadı (SMTP_TLS_STRICT=false sınayın)';
  return `Məktub göndərilmədi: ${m.slice(0, 200)}`;
}

// Göndərir və jurnala yazır. companyId verilməsə də (məs. şifrə bərpası) göndərir, lakin jurnala yazmır.
export async function sendEmail({ to, subject, body, companyId = null, candidateId = null, related = null, userId = null, inReplyTo = null }) {
  if (!smtpConfigured()) throw new AIError('SMTP konfiqurasiya edilməyib. Linki kopyalayıb namizədə özünüz göndərin və ya serverdə SMTP_* dəyərlərini təyin edin.', { status: 503, code: 'smtp_not_configured' });
  to = String(to || '').trim();
  if (!EMAIL_RE.test(to)) throw new AIError('Alıcının e-poçt ünvanı yoxdur və ya yanlışdır', { status: 400 });
  subject = String(subject || '').trim().slice(0, 300);
  body = String(body || '').trim().slice(0, 20000);
  if (!subject || !body) throw new AIError('Mövzu və mətn boş ola bilməz', { status: 400 });
  if (/@example\.(com|org|net)$/i.test(to)) throw new AIError('Test (DEMO) ünvanına məktub göndərilmir', { status: 400, code: 'demo_address' });

  const company = companyId ? one('SELECT name FROM companies WHERE id = ?', companyId)?.name : null;
  const messageId = `<${crypto.randomBytes(12).toString('hex')}@${fromDomain()}>`;
  const prev = inReplyTo ? one('SELECT message_id FROM emails WHERE company_id = ? AND message_id = ?', companyId, inReplyTo) : null;
  const eid = id('em');
  const log = (status, error = null) => companyId && run(
    'INSERT INTO emails (id, company_id, direction, candidate_id, related, from_addr, to_addr, subject, body, message_id, in_reply_to, status, error, read_at, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,datetime(\'now\'),?)',
    eid, companyId, 'out', candidateId, related, addrOf(config.smtp.from), to, subject, body, messageId, prev?.message_id || null, status, error, userId,
  );
  try {
    const t = await getTransport();
    await t.sendMail({
      from: config.smtp.from, to, subject, text: body, html: renderHtml(body, { company }),
      replyTo: replyTo(), messageId,
      ...(prev ? { inReplyTo: prev.message_id, references: [prev.message_id] } : {}),
    });
  } catch (e) {
    const msg = friendlySmtpError(e);
    log('failed', msg);
    throw new AIError(msg, { status: 502, code: 'smtp_failed' });
  }
  log('sent');
  return { sent: true, message_id: messageId, email_id: companyId ? eid : null };
}

// Parametrlər səhifəsi: SMTP bağlantısını yoxlayır (məktub göndərmədən)
export async function verifySmtp() {
  if (!smtpConfigured()) return { ok: false, error: 'SMTP_HOST təyin edilməyib' };
  try { await (await getTransport()).verify(); return { ok: true }; } catch (e) { return { ok: false, error: friendlySmtpError(e) }; }
}

export function emailStatus() {
  const st = one("SELECT value FROM kv_state WHERE key = 'imap_status'");
  let imap = null;
  try { imap = st ? JSON.parse(st.value) : null; } catch { /* ignore */ }
  return {
    smtp: smtpConfigured(), smtp_host: config.smtp.host || null, from: config.smtp.from, reply_to: replyTo() || null,
    imap: imapConfigured(), imap_host: config.imap.host || null, imap_interval_sec: config.imap.intervalSec, imap_last: imap,
  };
}

export function listEmails(companyId, { candidateId, direction, unread, limit = 100 } = {}) {
  const where = ['e.company_id = ?'];
  const p = [companyId];
  if (candidateId) { where.push('e.candidate_id = ?'); p.push(candidateId); }
  if (direction === 'in' || direction === 'out') { where.push('e.direction = ?'); p.push(direction); }
  if (unread) where.push('e.read_at IS NULL');
  return {
    unread: one("SELECT COUNT(*) AS n FROM emails WHERE company_id = ? AND direction = 'in' AND read_at IS NULL", companyId).n,
    items: all(`SELECT e.id, e.direction, e.candidate_id, c.full_name AS candidate_name, e.from_addr, e.to_addr, e.subject, e.body, e.status, e.error, e.read_at, e.created_at
      FROM emails e LEFT JOIN candidates c ON c.id = e.candidate_id WHERE ${where.join(' AND ')} ORDER BY e.created_at DESC, e.rowid DESC LIMIT ?`, ...p, Math.min(500, Number(limit) || 100)),
  };
}

export function markEmailRead(companyId, emailId = null, candidateId = null) {
  if (emailId) run("UPDATE emails SET read_at = datetime('now') WHERE company_id = ? AND id = ? AND read_at IS NULL", companyId, emailId);
  else if (candidateId) run("UPDATE emails SET read_at = datetime('now') WHERE company_id = ? AND candidate_id = ? AND read_at IS NULL", companyId, candidateId);
  else run("UPDATE emails SET read_at = datetime('now') WHERE company_id = ? AND read_at IS NULL", companyId);
  return { ok: true };
}

// Namizədə son göndərilmiş məktub (cavab yazanda eyni yazışmaya bağlamaq üçün)
export const lastOutgoing = (companyId, candidateId) => one("SELECT message_id FROM emails WHERE company_id = ? AND candidate_id = ? AND direction = 'out' AND status = 'sent' ORDER BY created_at DESC, rowid DESC LIMIT 1", companyId, candidateId)?.message_id || null;

export { KINDS as EMAIL_KINDS };
