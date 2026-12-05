// E-poçt: AI ilə mətn hazırlama + SMTP ilə göndərmə (yalnız HR təsdiqi ilə çağırılır).
import { aiCall, AIError } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { config } from '../config.js';
import { one } from '../db.js';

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

let transporter;
export const smtpConfigured = () => !!config.smtp.host;

export async function sendEmail({ to, subject, body }) {
  if (!smtpConfigured()) throw new AIError('SMTP konfiqurasiya edilməyib. Linki kopyalayıb namizədə özünüz göndərin və ya .env-də SMTP_* dəyərlərini təyin edin.', { status: 503, code: 'smtp_not_configured' });
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new AIError('Namizədin e-poçt ünvanı yoxdur və ya yanlışdır', { status: 400 });
  const nodemailer = await import('nodemailer');
  transporter ??= nodemailer.default.createTransport({
    host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  const info = await transporter.sendMail({ from: config.smtp.from, to, subject, text: body });
  return { sent: true, message_id: info.messageId };
}

export { KINDS as EMAIL_KINDS };
