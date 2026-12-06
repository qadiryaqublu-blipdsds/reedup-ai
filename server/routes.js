// HTTP API. Bütün endpoint-lər real backend əməliyyatlarıdır; tenant izolyasiyası req.companyId ilə.
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { one, all, run, id, json, audit, tx } from './db.js';
import { requireUser, requireRole, requireApiKey, issueSession, clearSession, hashPassword, checkPassword, newApiKey, HttpError, sha256 } from './auth.js';
import { sseHandler } from './events.js';
import { unreadCount } from './db.js';
import { pollMailbox } from './modules/mailbox.js';
import { adjustCredits, getBalance, monthlyUsage, AIError } from './ai/service.js';
import * as cv from './modules/cv.js';
import * as matching from './modules/matching.js';
import * as jobs from './modules/jobs.js';
import * as iv from './modules/interviews.js';
import * as ats from './modules/ats.js';
import * as analytics from './modules/analytics.js';
import * as assistant from './modules/assistant.js';
import * as email from './modules/email.js';
import * as whatsapp from './modules/whatsapp.js';
import * as livekit from './modules/livekit.js';
import * as aggregator from './modules/job-aggregator.js';
import * as ext from './routes-ext.js';
import { mountCrawler } from './crawler/routes.js';
import { claimCompany as claimCrawlerCompany, targetCompanyId as targetCrawlerCompany } from './crawler/publish.js';
import { publishNow as publishCrawlerNow, startManualRun as startCrawlerRun } from './crawler/engine.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => cb(null, /\.(pdf|docx?|txt)$/i.test(file.originalname)),
});
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const aiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const publicLimiter = rateLimit({ windowMs: 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false });
// multer latin1 ilə oxuyur; Azərbaycan hərfləri üçün düzəliş
const fname = (f) => Buffer.from(f.originalname, 'latin1').toString('utf8');
// Elementləri ən çox `limit` paralel iş ilə emal edir
async function mapLimit(items, limit, fn) {
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}

export function buildRouter() {
  const r = express.Router();

  // ---------- Sağlamlıq ----------
  // Açıq qiymət cədvəli (tanıtım səhifəsi üçün) — mənbə config.credits, gizli məlumat yoxdur
  r.get('/pricing', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ credit_costs: config.credits.cost, signup_bonus: config.credits.signupBonus, credit_azn: 0.1 });
  });
  r.get('/health', (_req, res) => res.json({ ok: true, provider: config.ai.provider, smtp: email.smtpConfigured(), imap: email.imapConfigured(), time: new Date().toISOString() }));

  // ---------- Auth ----------
  r.post('/auth/register', authLimiter, wrap(async (req, res) => {
    if (!config.allowRegistration) throw new HttpError(403, 'Qeydiyyat bağlıdır');
    const { company, name, email: mail, password } = req.body || {};
    if (!company || !name || !mail || !password) throw new HttpError(400, 'Bütün sahələr tələb olunur');
    if (String(password).length < 8) throw new HttpError(400, 'Şifrə ən az 8 simvol olmalıdır');
    if (one('SELECT id FROM users WHERE email = ?', String(mail).toLowerCase())) throw new HttpError(409, 'Bu e-poçt artıq qeydiyyatdadır');
    const cid = id('co');
    const uid = id('usr');
    tx(() => {
      run('INSERT INTO companies (id, name, credits) VALUES (?,?,0)', cid, String(company).slice(0, 200));
      run('INSERT INTO users (id, company_id, email, name, password_hash, role) VALUES (?,?,?,?,?,?)', uid, cid, String(mail).toLowerCase(), String(name).slice(0, 120), hashPassword(String(password)), 'owner');
    });
    if (config.credits.signupBonus > 0) adjustCredits(cid, config.credits.signupBonus, 'signup_bonus', null, uid);
    const user = one('SELECT * FROM users WHERE id = ?', uid);
    issueSession(res, user);
    audit({ user, ip: req.ip }, 'auth.register', 'company', cid);
    res.status(201).json({ user: { id: uid, name: user.name, email: user.email, role: user.role }, company_id: cid });
  }));

  r.post('/auth/login', authLimiter, wrap(async (req, res) => {
    const { email: mail, password } = req.body || {};
    const user = one('SELECT * FROM users WHERE email = ?', String(mail || '').toLowerCase());
    if (!user || !checkPassword(String(password || ''), user.password_hash)) throw new HttpError(401, 'E-poçt və ya şifrə yanlışdır');
    issueSession(res, user);
    audit({ user, ip: req.ip }, 'auth.login', 'user', user.id);
    res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  }));

  r.post('/auth/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });

  // Şifrə bərpası: link e-poçtla göndərilir (1 saat etibarlı, bir dəfəlik). Ünvanın qeydiyyatda olub-olmadığı bildirilmir.
  r.post('/auth/forgot', authLimiter, wrap(async (req, res) => {
    if (!email.smtpConfigured()) throw new HttpError(503, 'E-poçt xidməti hələ qurulmayıb. Şifrəni bərpa etmək üçün şirkət sahibinə müraciət edin.', 'smtp_not_configured');
    const mail = String(req.body?.email || '').trim().toLowerCase();
    if (!email.EMAIL_RE.test(mail)) throw new HttpError(400, 'E-poçt ünvanını düzgün yazın');
    const user = one('SELECT id, name, email FROM users WHERE email = ?', mail);
    if (user) {
      const recent = one("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > datetime('now', '-15 minutes')", user.id).n;
      if (recent < 3) {
        const token = crypto.randomBytes(32).toString('base64url');
        run("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?,?,datetime('now','+1 hour'))", sha256(token), user.id);
        const link = `${config.publicUrl.replace(/\/$/, '')}${config.basePath}/#reset=${token}`;
        try {
          await email.sendEmail({ to: user.email, subject: 'Reedup AI — şifrənin bərpası', body: `Salam, ${user.name}!\n\nŞifrənizi yeniləmək üçün aşağıdakı linkə keçin (1 saat etibarlıdır):\n${link}\n\nBu sorğunu siz göndərməmisinizsə, bu məktubu nəzərə almayın — şifrəniz dəyişməyəcək.\n\nReedup AI` });
        } catch (e) { console.error('Şifrə bərpası məktubu göndərilmədi:', e.message); }
        audit({ user: { id: user.id }, ip: req.ip }, 'auth.forgot', 'user', user.id);
      }
    }
    res.json({ ok: true, message: 'Bu ünvan qeydiyyatdadırsa, şifrəni yeniləmək üçün link göndərildi. Poçt qutunuzu (və "Spam" qovluğunu) yoxlayın.' });
  }));
  r.post('/auth/reset', authLimiter, wrap(async (req, res) => {
    const { token, password } = req.body || {};
    if (!token || String(password || '').length < 8) throw new HttpError(400, 'Yeni şifrə ən az 8 simvol olmalıdır');
    const pr = one("SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')", sha256(String(token)));
    if (!pr) throw new HttpError(400, 'Link etibarsızdır və ya müddəti bitib. Yenisini istəyin.', 'reset_invalid');
    tx(() => {
      run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(String(password)), pr.user_id);
      run("UPDATE password_resets SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL", pr.user_id);
    });
    const user = one('SELECT * FROM users WHERE id = ?', pr.user_id);
    issueSession(res, user);
    audit({ user, ip: req.ip }, 'auth.reset', 'user', user.id);
    res.json({ ok: true });
  }));

  // ---------- Namizəd tərəfli (public) müsahibə ----------
  r.get('/public/interviews/:token', publicLimiter, wrap(async (req, res) => res.json(iv.publicInterview(req.params.token))));
  r.post('/public/interviews/:token/consent', publicLimiter, wrap(async (req, res) => {
    if (req.body?.accept !== true) throw new HttpError(400, 'Razılıq tələb olunur');
    res.json(iv.giveConsent(req.params.token));
  }));
  r.post('/public/interviews/:token/live-confirm', publicLimiter, wrap(async (req, res) => res.json(iv.confirmLiveInterview(req.params.token))));
  r.post('/public/interviews/:token/live-token', publicLimiter, wrap(async (req, res) => res.json(await iv.candidateLiveToken(req.params.token))));
  r.put('/public/interviews/:token/answers', publicLimiter, wrap(async (req, res) => res.json(iv.saveAnswers(req.params.token, req.body?.answers))));
  r.post('/public/interviews/:token/submit', publicLimiter, wrap(async (req, res) => res.json(await iv.submitInterview(req.params.token, req.body?.answers))));

  ext.mountPublic(r);
  // Vacancy Crawler idarəetməsi (öz açarı ilə: x-crawler-key)
  mountCrawler(r);

  // ---------- İnteqrasiya API (mövcud Reedup backend-i üçün, X-Api-Key) ----------
  const integ = express.Router();
  integ.use(requireApiKey);
  integ.put('/vacancies/:externalId', wrap(async (req, res) => res.json(ats.upsertVacancy(req.companyId, null, { ...req.body, external_id: req.params.externalId }))));
  integ.post('/applications', aiLimiter, upload.single('cv'), wrap(async (req, res) => {
    // body: vacancy_external_id, candidate_external_id, cv_text (fayl yoxdursa), source, consent_processing, consent_matching, auto_score
    const b = req.body || {};
    const v = one('SELECT id FROM vacancies WHERE company_id = ? AND external_id = ?', req.companyId, String(b.vacancy_external_id || ''));
    if (!v) throw new HttpError(404, 'Vakansiya tapılmadı (əvvəlcə PUT /vacancies/:externalId)');
    let cand = b.candidate_external_id ? one('SELECT id FROM candidates WHERE company_id = ? AND external_id = ?', req.companyId, String(b.candidate_external_id)) : null;
    let duplicate = null;
    if (!cand) {
      const out = await cv.ingestCV({
        companyId: req.companyId, buffer: req.file?.buffer, filename: req.file ? fname(req.file) : 'cv.txt', text: req.file ? undefined : b.cv_text,
        source: b.source || 'reedup', externalId: b.candidate_external_id || null,
        consent: { processing: b.consent_processing !== 'false' && b.consent_processing !== false, matching: b.consent_matching === 'true' || b.consent_matching === true },
      });
      cand = out.candidate;
      duplicate = out.duplicate;
    }
    const app = ats.applyToVacancy(req.companyId, { candidateId: cand.id, vacancyId: v.id, source: b.source || 'reedup' });
    let score = null;
    if (b.auto_score !== 'false' && b.auto_score !== false) score = await cv.scoreCandidate({ companyId: req.companyId, candidateId: cand.id, vacancyId: v.id });
    res.status(201).json({ application: app, candidate_id: cand.id, duplicate, score });
  }));
  integ.post('/applications/:id/stage', wrap(async (req, res) => res.json(ats.changeStage(req.companyId, null, req.params.id, req.body?.stage, { offerStatus: req.body?.offer_status }))));
  integ.get('/vacancies/:externalId/ranking', wrap(async (req, res) => {
    const v = one('SELECT id FROM vacancies WHERE company_id = ? AND external_id = ?', req.companyId, req.params.externalId);
    if (!v) throw new HttpError(404, 'Vakansiya tapılmadı');
    res.json(cv.rankingForVacancy(req.companyId, v.id));
  }));
  integ.post('/jobs', publicLimiter, wrap(async (req, res) => {
    const result = aggregator.submitPartnerJob(req.companyId, req.body || {});
    res.status(result.created ? 201 : 200).json(result);
  }));
  integ.get('/jobs', publicLimiter, (req, res) => res.json(aggregator.publicJobs(req.companyId, {
    q: req.query.q, location: req.query.location, employmentType: req.query.type,
    page: req.query.page, limit: req.query.limit,
  })));
  integ.get('/interviews/:id', wrap(async (req, res) => res.json(iv.getInterview(req.companyId, req.params.id) ?? (() => { throw new HttpError(404, 'Tapılmadı'); })())));
  r.use('/v1', integ);

  // ---------- Daxil olmuş istifadəçi ----------
  r.use(requireUser);
  ext.mountPrivate(r);

  r.get('/me', (req, res) => {
    const company = one('SELECT id, name, credits, monthly_credit_limit, api_key_prefix, created_at FROM companies WHERE id = ?', req.companyId);
    res.json({ user: req.user, company: { ...company, month_usage: monthlyUsage(req.companyId) }, provider: config.ai.provider, smtp: email.smtpConfigured(), imap: email.imapConfigured(), livekit_available: livekit.liveKitAvailable(), credit_costs: config.credits.cost, media_retention_days: config.media.retentionDays });
  });

  // Canlı hadisələr (bildiriş, gələn məktub) — EventSource
  r.get('/events', (req, res) => sseHandler(req, res, {
    unread: unreadCount(req.companyId),
    email_unread: one("SELECT COUNT(*) AS n FROM emails WHERE company_id = ? AND direction = 'in' AND read_at IS NULL", req.companyId).n,
  }));

  // E-poçt yazışmaları
  r.get('/emails', (req, res) => res.json(email.listEmails(req.companyId, {
    candidateId: req.query.candidate_id || null, direction: req.query.direction, unread: req.query.unread === '1', limit: req.query.limit,
  })));
  r.post('/emails/read', (req, res) => res.json(email.markEmailRead(req.companyId, req.body?.id || null, req.body?.candidate_id || null)));
  r.get('/email/status', requireRole('hr'), (_req, res) => res.json(email.emailStatus()));
  r.post('/email/test', requireRole('owner'), wrap(async (req, res) => {
    const v = await email.verifySmtp();
    if (!v.ok) return res.status(502).json({ error: v.error, code: 'smtp_failed' });
    const out = await email.sendEmail({ to: req.user.email, subject: 'Reedup AI — test məktubu', body: `Salam, ${req.user.name}!\n\nBu test məktubudur: SMTP düzgün qurulub və məktublar göndərilir.\n\nBu məktuba cavab yazsanız və gələn məktublar (IMAP) qurulubsa, cavabınız bir neçə dəqiqəyə paneldə görünəcək.\n\nReedup AI`, companyId: req.companyId, userId: req.user.id, related: 'test' });
    audit(req, 'email.test', 'company', req.companyId);
    res.json({ ...out, to: req.user.email });
  }));
  r.post('/email/poll', requireRole('owner'), wrap(async (_req, res) => res.json(await pollMailbox())));

  // Komanda
  r.get('/team', (req, res) => res.json(all('SELECT id, name, email, role, created_at FROM users WHERE company_id = ?', req.companyId)));
  r.post('/team', requireRole('owner'), wrap(async (req, res) => {
    const { name, email: mail, password, role } = req.body || {};
    if (!name || !mail || !password || String(password).length < 8) throw new HttpError(400, 'Ad, e-poçt və ən az 8 simvollu şifrə tələb olunur');
    if (!['hr', 'viewer', 'owner'].includes(role)) throw new HttpError(400, 'Yanlış rol');
    if (one('SELECT id FROM users WHERE email = ?', String(mail).toLowerCase())) throw new HttpError(409, 'Bu e-poçt artıq qeydiyyatdadır');
    const uid = id('usr');
    run('INSERT INTO users (id, company_id, email, name, password_hash, role) VALUES (?,?,?,?,?,?)', uid, req.companyId, String(mail).toLowerCase(), String(name).slice(0, 120), hashPassword(String(password)), role);
    audit(req, 'team.add', 'user', uid, { role });
    // SMTP varsa yeni üzvə giriş linki göndərilir (şifrə məktubda YAZILMIR — onu sahib özü çatdırır)
    let emailed = false;
    if (email.smtpConfigured() && req.body?.send_email !== false) {
      const co = one('SELECT name FROM companies WHERE id = ?', req.companyId)?.name;
      try {
        await email.sendEmail({ to: String(mail).toLowerCase(), subject: `${co} sizi Reedup AI panelinə dəvət etdi`, body: `Salam, ${name}!\n\n${req.user.name} sizi ${co} şirkətinin Reedup AI işə qəbul panelinə əlavə etdi.\n\nGiriş: ${config.publicUrl.replace(/\/$/, '')}${config.basePath}/\nE-poçt: ${String(mail).toLowerCase()}\n\nŞifrəni sizə ${req.user.name} ayrıca bildirəcək. İstəsəniz, giriş səhifəsində "Şifrəni unutmusunuz?" ilə öz şifrənizi təyin edə bilərsiniz.\n\nReedup AI`, companyId: req.companyId, related: 'team_invite', userId: req.user.id });
        emailed = true;
      } catch (e) { console.error('Dəvət məktubu göndərilmədi:', e.message); }
    }
    res.status(201).json({ id: uid, emailed });
  }));

  // Parametrlər: API açarı, kredit limiti
  r.post('/settings/api-key', requireRole('owner'), (req, res) => {
    const k = newApiKey();
    run('UPDATE companies SET api_key_hash = ?, api_key_prefix = ? WHERE id = ?', k.hash, k.prefix, req.companyId);
    audit(req, 'settings.api_key_rotated', 'company', req.companyId);
    res.json({ api_key: k.key, note: 'Bu açar yalnız bir dəfə göstərilir. Mövcud Reedup backend-inin .env faylında saxlayın.' });
  });
  r.put('/settings/limits', requireRole('owner'), (req, res) => {
    const lim = req.body?.monthly_credit_limit;
    run('UPDATE companies SET monthly_credit_limit = ? WHERE id = ?', lim === null || lim === '' ? null : Math.max(0, Number(lim) || 0), req.companyId);
    audit(req, 'settings.limit', 'company', req.companyId, { lim });
    res.json({ ok: true });
  });
  r.get('/credits', (req, res) => res.json({
    balance: getBalance(req.companyId), month_usage: monthlyUsage(req.companyId),
    ledger: all('SELECT delta, balance, reason, ref, created_at FROM credit_ledger WHERE company_id = ? ORDER BY id DESC LIMIT 100', req.companyId),
  }));
  r.get('/aggregator', requireRole('owner'), (req, res) => res.json(aggregator.dashboard(req.companyId)));
  r.post('/aggregator/sources', requireRole('owner'), wrap(async (req, res) => {
    const source = aggregator.saveSource(req.companyId, req.user.id, req.body || {});
    audit(req, 'aggregator.source.create', 'aggregator_source', source.id, { source_key: source.source_key, enabled: source.enabled });
    res.status(201).json(source);
  }));
  r.put('/aggregator/sources/:id', requireRole('owner'), wrap(async (req, res) => {
    const source = aggregator.saveSource(req.companyId, req.user.id, req.body || {}, req.params.id);
    audit(req, 'aggregator.source.update', 'aggregator_source', source.id, { source_key: source.source_key, enabled: source.enabled });
    res.json(source);
  }));
  r.delete('/aggregator/sources/:id', requireRole('owner'), (req, res) => {
    const result = aggregator.disableSource(req.companyId, req.params.id);
    audit(req, 'aggregator.source.disable', 'aggregator_source', req.params.id);
    res.json(result);
  });
  r.post('/aggregator/sources/:id/run', requireRole('owner'), publicLimiter, wrap(async (req, res) => {
    audit(req, 'aggregator.source.run', 'aggregator_source', req.params.id, { trigger: 'manual' });
    res.json(await aggregator.collectSource(req.companyId, req.params.id, 'manual'));
  }));
  r.get('/aggregator/jobs', requireRole('owner'), (req, res) => res.json(aggregator.listJobs(req.companyId, {
    status: req.query.status, q: req.query.q, limit: req.query.limit,
  })));
  r.put('/aggregator/jobs/:id/moderation', requireRole('owner'), (req, res) => {
    const result = aggregator.moderateJob(req.companyId, req.user.id, req.params.id, req.body?.status);
    audit(req, `aggregator.job.${result.status}`, 'aggregator_job', req.params.id);
    res.json(result);
  });
  // Toplayıcı hələ heç bir şirkətə bağlı deyilsə, sahib onu öz şirkətinə bağlayır və elanlar dərhal moderasiyaya düşür
  r.post('/aggregator/crawler/claim', requireRole('owner'), wrap(async (req, res) => {
    if (!claimCrawlerCompany(req.companyId)) throw new HttpError(409, 'Toplayıcı artıq başqa şirkətə bağlıdır');
    audit(req, 'aggregator.crawler.claim', 'company', req.companyId);
    res.json({ ok: true, published: await publishCrawlerNow() });
  }));
  // "İndi topla": bütün aktiv mənbələr arxa planda işləyir, nəticə paneldə görünür
  r.post('/aggregator/crawler/run', requireRole('owner'), (req, res) => {
    if (!targetCrawlerCompany() || targetCrawlerCompany() !== req.companyId) {
      throw new HttpError(403, 'Toplayıcı bu şirkətə bağlı deyil');
    }
    const result = startCrawlerRun();
    if (!result.started) throw new HttpError(409, result.reason);
    audit(req, 'aggregator.crawler.run', 'company', req.companyId);
    res.status(202).json({ ok: true });
  });
  // Crawler mənbəsindən gələn gözləyən vakansiyaları birdəfəlik təsdiqlə/rədd et
  r.post('/aggregator/crawler/bulk-moderation', requireRole('owner'), (req, res) => {
    const result = aggregator.bulkModerate(req.companyId, req.user.id, { crawlSource: req.body?.source, status: req.body?.status });
    audit(req, `aggregator.crawler.bulk_${result.status}`, 'crawl_source', String(req.body?.source || ''), { changed: result.changed });
    res.json(result);
  });
  r.get('/ai-logs', requireRole('hr'), (req, res) => res.json({
    logs: all('SELECT service, provider, model, tier, input_tokens, output_tokens, cost_usd, credits, status, error, attempts, duration_ms, created_at FROM ai_logs WHERE company_id = ? ORDER BY id DESC LIMIT 200', req.companyId),
    summary: all("SELECT service, COUNT(*) AS calls, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens, ROUND(SUM(cost_usd),4) AS cost_usd, SUM(credits) AS credits, SUM(status='error') AS errors FROM ai_logs WHERE company_id = ? AND created_at >= datetime('now','start of month') GROUP BY service", req.companyId),
  }));
  r.get('/audit', requireRole('owner'), (req, res) => res.json(all('SELECT a.action, a.entity, a.entity_id, a.meta, a.created_at, u.name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id WHERE a.company_id = ? ORDER BY a.id DESC LIMIT 200', req.companyId)));

  // ---------- Vakansiyalar ----------
  r.get('/vacancies', (req, res) => res.json(ats.listVacancies(req.companyId, { status: req.query.status })));
  r.get('/vacancies/templates', (_req, res) => res.json(jobs.TEMPLATES));
  r.post('/vacancies', requireRole('hr'), wrap(async (req, res) => {
    const v = ats.upsertVacancy(req.companyId, req.user.id, { ...req.body, external_id: undefined });
    audit(req, 'vacancy.create', 'vacancy', v.id);
    res.status(201).json(v);
  }));
  r.get('/vacancies/:id', (req, res, next) => { const v = ats.getVacancy(req.companyId, req.params.id); v ? res.json(v) : next(new HttpError(404, 'Tapılmadı')); });
  r.put('/vacancies/:id', requireRole('hr'), wrap(async (req, res) => {
    const v = ats.upsertVacancy(req.companyId, req.user.id, req.body, req.params.id);
    audit(req, 'vacancy.update', 'vacancy', v.id);
    res.json(v);
  }));
  r.post('/vacancies/bias-check', (req, res) => res.json({ flags: jobs.biasCheck(req.body?.text) }));
  r.post('/vacancies/generate', requireRole('hr'), aiLimiter, wrap(async (req, res) => res.json(await jobs.generateJD({ ...req.body, companyId: req.companyId, userId: req.user.id }))));
  r.get('/vacancies/:id/ranking', (req, res) => res.json(cv.rankingForVacancy(req.companyId, req.params.id)));
  r.post('/vacancies/:id/match', requireRole('hr'), aiLimiter, wrap(async (req, res) => res.json(await matching.matchForVacancy({ companyId: req.companyId, userId: req.user.id, vacancyId: req.params.id, limit: Number(req.body?.limit) || 15, useAI: req.body?.use_ai !== false }))));
  r.get('/vacancies/:id/salary', (req, res) => { const v = ats.getVacancy(req.companyId, req.params.id); res.json(v ? jobs.internalSalaryRange(req.companyId, v.title) : { available: false }); });

  // ---------- Namizədlər / CV ----------
  r.get('/candidates', (req, res) => {
    const q = `%${String(req.query.q || '').toLowerCase()}%`;
    res.json(all(
      `SELECT c.id, c.full_name, c.email, c.city, c.total_experience_years, c.parse_status, c.duplicate_of, c.source, c.created_at, c.consent_matching,
              json_extract(c.profile,'$.headline') AS headline,
              (SELECT COUNT(*) FROM applications a WHERE a.candidate_id = c.id) AS applications,
              (SELECT MAX(score) FROM cv_scores s WHERE s.candidate_id = c.id) AS best_score
       FROM candidates c WHERE c.company_id = ? AND (lower(coalesce(c.full_name,'')) LIKE ? OR c.skills_index LIKE ? OR lower(coalesce(json_extract(c.profile,'$.headline'),'')) LIKE ?)
       ORDER BY c.created_at DESC LIMIT 500`, req.companyId, q, q, q));
  });
  r.post('/candidates/upload', requireRole('hr'), aiLimiter, upload.array('files', 20), wrap(async (req, res) => {
    const vacancyId = req.body?.vacancy_id || null;
    if (vacancyId && !one('SELECT id FROM vacancies WHERE id = ? AND company_id = ?', vacancyId, req.companyId)) throw new HttpError(404, 'Vakansiya tapılmadı');
    if (!req.files?.length) throw new HttpError(400, 'Fayl seçilməyib (PDF, DOC, DOCX, TXT)');
    if (req.body?.consent_processing !== 'true') throw new HttpError(400, 'Namizədlərin məlumatlarının emalına razılığı təsdiqlənməlidir');
    // CV-lər paralel emal olunur (eyni anda CV_CONCURRENCY ədəd) — 20 CV ardıcıl ~3 dəq əvəzinə ~40-60 san.
    // Nəticələrin sırası faylların sırası ilə eynidir.
    const results = new Array(req.files.length);
    const seen = new Set();
    let stop = null; // kredit/limit bitibsə qalan fayllar başlamır
    const work = async (f, i) => {
      const name = fname(f);
      const hash = crypto.createHash('sha256').update(f.buffer).digest('hex');
      if (seen.has(hash)) { results[i] = { file: name, ok: false, error: 'Bu fayl eyni yükləmədə təkrarlanır' }; return; }
      seen.add(hash);
      if (stop) { results[i] = { file: name, ok: false, error: stop }; return; }
      try {
        const { candidate, duplicate } = await cv.ingestCV({ companyId: req.companyId, userId: req.user.id, buffer: f.buffer, filename: name, source: req.body?.source || 'upload', consent: { processing: true, matching: req.body?.consent_matching === 'true' } });
        let score = null;
        if (vacancyId && !duplicate) {
          ats.applyToVacancy(req.companyId, { candidateId: candidate.id, vacancyId, source: req.body?.source || 'upload', recruiterUserId: req.user.id });
          score = await cv.scoreCandidate({ companyId: req.companyId, userId: req.user.id, candidateId: candidate.id, vacancyId });
        }
        results[i] = { file: name, ok: true, candidate_id: candidate.id, full_name: candidate.full_name, duplicate, score: score?.score ?? null };
      } catch (e) {
        results[i] = { file: name, ok: false, error: e.message };
        if (e.code === 'insufficient_credits' || e.code === 'monthly_limit' || e.code === 'not_configured') stop = e.message;
      }
    };
    await mapLimit(req.files, config.ai.cvConcurrency, work);
    audit(req, 'cv.upload', 'candidate', null, { count: results.length });
    res.json({ results });
  }));
  r.get('/candidates/:id', (req, res, next) => {
    const c = cv.getCandidate(req.companyId, req.params.id);
    if (!c) return next(new HttpError(404, 'Tapılmadı'));
    const scores = all('SELECT s.id, s.score, s.vacancy_id, v.title AS vacancy_title, s.created_at FROM cv_scores s JOIN vacancies v ON v.id = s.vacancy_id WHERE s.candidate_id = ? ORDER BY s.created_at DESC', c.id);
    res.json({ ...c, scores, applications: ats.listApplications(req.companyId, { candidateId: c.id }), interviews: all('SELECT id, status, created_at, vacancy_id FROM interviews WHERE candidate_id = ?', c.id), alternatives: matching.alternativeVacancies(req.companyId, c.id) });
  });
  r.put('/candidates/:id/consent', requireRole('hr'), (req, res) => {
    const c = one('SELECT id FROM candidates WHERE id = ? AND company_id = ?', req.params.id, req.companyId);
    if (!c) throw new HttpError(404, 'Tapılmadı');
    run("UPDATE candidates SET consent_matching = ?, consent_at = datetime('now') WHERE id = ?", req.body?.consent_matching ? 1 : 0, c.id);
    audit(req, 'candidate.consent', 'candidate', c.id, { consent_matching: !!req.body?.consent_matching });
    res.json({ ok: true });
  });
  r.delete('/candidates/:id', requireRole('hr'), (req, res) => {
    const out = ats.deleteCandidate(req.companyId, req.params.id);
    audit(req, 'candidate.delete', 'candidate', req.params.id);
    res.json(out);
  });
  r.post('/candidates/:id/score', requireRole('hr'), aiLimiter, wrap(async (req, res) => {
    const vacancyId = req.body?.vacancy_id;
    if (!vacancyId) throw new HttpError(400, 'vacancy_id tələb olunur');
    res.json(await cv.scoreCandidate({ companyId: req.companyId, userId: req.user.id, candidateId: req.params.id, vacancyId }));
  }));
  r.post('/candidates/:id/apply', requireRole('hr'), wrap(async (req, res) => res.json(ats.applyToVacancy(req.companyId, { candidateId: req.params.id, vacancyId: req.body?.vacancy_id, source: req.body?.source || 'ai_match', recruiterUserId: req.user.id }))));
  r.get('/scores/:id', (req, res, next) => { const s = cv.getScore(req.companyId, req.params.id); s ? res.json(s) : next(new HttpError(404, 'Tapılmadı')); });
  r.get('/scores/:id/report.txt', (req, res, next) => {
    const t = cv.scoreReportText(req.companyId, req.params.id);
    if (!t) return next(new HttpError(404, 'Tapılmadı'));
    res.setHeader('content-disposition', `attachment; filename="cv-hesabat-${req.params.id}.txt"`);
    res.type('text/plain; charset=utf-8').send(t);
  });

  // ---------- Müraciətlər ----------
  r.get('/applications', (req, res) => res.json(ats.listApplications(req.companyId, { vacancyId: req.query.vacancy_id, days: req.query.days })));
  r.post('/applications/:id/stage', requireRole('hr'), wrap(async (req, res) => {
    const a = ats.changeStage(req.companyId, req.user.id, req.params.id, req.body?.stage, { offerStatus: req.body?.offer_status });
    audit(req, 'application.stage', 'application', a.id, { stage: a.stage });
    res.json(a);
  }));
  r.put('/applications/:id', requireRole('hr'), (req, res) => {
    const a = one('SELECT id FROM applications WHERE id = ? AND company_id = ?', req.params.id, req.companyId);
    if (!a) throw new HttpError(404, 'Tapılmadı');
    run('UPDATE applications SET cost = ?, source = COALESCE(?, source) WHERE id = ?', req.body?.cost === '' ? null : Number(req.body?.cost) || null, req.body?.source || null, a.id);
    res.json(one('SELECT * FROM applications WHERE id = ?', a.id));
  });

  // ---------- Müsahibə ----------
  r.get('/question-sets', (req, res) => res.json(all('SELECT id, title, vacancy_id, language, created_at, json_array_length(questions) AS count FROM question_sets WHERE company_id = ? ORDER BY created_at DESC', req.companyId)));
  r.get('/question-sets/:id', (req, res, next) => { const q = iv.getQuestionSet(req.companyId, req.params.id); q ? res.json(q) : next(new HttpError(404, 'Tapılmadı')); });
  r.post('/question-sets/generate', requireRole('hr'), aiLimiter, wrap(async (req, res) => res.json(await iv.generateQuestions({ companyId: req.companyId, userId: req.user.id, vacancyId: req.body?.vacancy_id, title: req.body?.title, categories: req.body?.categories, count: req.body?.count, language: req.body?.language }))));
  r.put('/question-sets/:id', requireRole('hr'), wrap(async (req, res) => res.json(iv.updateQuestionSet(req.companyId, req.params.id, req.body || {}))));
  r.get('/interviews', (req, res) => res.json(iv.listInterviews(req.companyId, { vacancyId: req.query.vacancy_id, status: req.query.status })));
  r.post('/interviews', requireRole('hr'), wrap(async (req, res) => {
    const out = iv.createInterview({ companyId: req.companyId, userId: req.user.id, candidateId: req.body?.candidate_id, vacancyId: req.body?.vacancy_id, questionSetId: req.body?.question_set_id, expiresDays: Number(req.body?.expires_days) || 7, timeLimitMin: Number(req.body?.time_limit_min) || null, mode: req.body?.mode || 'text', maxFollowups: Number(req.body?.max_followups) || 0, answerLimitSec: Number(req.body?.answer_limit_sec) || null, scheduledAt: req.body?.scheduled_at, durationMin: req.body?.duration_min });
    audit(req, 'interview.create', 'interview', out.interview.id);
    res.status(201).json({ interview: out.interview, link: out.link, whatsapp_link: out.interview.mode === 'whatsapp' ? whatsapp.startLink(out.token) : null });
  }));
  r.get('/interviews/:id', (req, res, next) => { const x = iv.getInterview(req.companyId, req.params.id); x ? res.json(x) : next(new HttpError(404, 'Tapılmadı')); });
  r.post('/interviews/:id/live-token', requireRole('hr'), wrap(async (req, res) => {
    const token = await iv.hrLiveToken(req.companyId, req.params.id, req.user);
    audit(req, 'interview.live_join', 'interview', req.params.id);
    res.json(token);
  }));
  r.post('/interviews/:id/reschedule', requireRole('hr'), wrap(async (req, res) => {
    const out = iv.rescheduleLiveInterview(req.companyId, req.params.id, req.body?.scheduled_at, req.body?.duration_min);
    audit(req, 'interview.reschedule', 'interview', req.params.id, { scheduled_at: out.scheduled_at });
    res.json(out);
  }));
  r.get('/interviews/:id/evaluations', requireRole('hr'), (req, res) => res.json(iv.listEvaluations(req.companyId, req.params.id)));
  r.put('/interviews/:id/evaluation', requireRole('hr'), (req, res) => {
    const out = iv.saveEvaluation(req.companyId, req.params.id, req.user.id, req.body || {});
    audit(req, 'interview.evaluate', 'interview', req.params.id, { rating: out.rating });
    res.json(out);
  });
  r.post('/interviews/:id/report', requireRole('hr'), aiLimiter, wrap(async (req, res) => res.json(await iv.generateReport({ companyId: req.companyId, userId: req.user.id, interviewId: req.params.id }))));
  // Dəvət: əvvəl qaralama (AI), sonra HR "Göndər" düyməsi ilə təsdiqləyir
  // Qeyd: companyId/userId sorğu gövdəsindən GƏLMİR (başqa şirkətin məlumatına müraciətin qarşısı alınır)
  r.post('/email/draft', requireRole('hr'), aiLimiter, wrap(async (req, res) => {
    const b = req.body || {};
    res.json(await email.draftEmail({ kind: b.kind, candidateId: b.candidateId ?? b.candidate_id, vacancyId: b.vacancyId ?? b.vacancy_id, notes: b.notes, link: b.link, language: b.language, companyId: req.companyId, userId: req.user.id }));
  }));
  r.post('/email/send', requireRole('hr'), wrap(async (req, res) => {
    const c = one('SELECT id, email FROM candidates WHERE id = ? AND company_id = ?', req.body?.candidate_id, req.companyId);
    if (!c) throw new HttpError(404, 'Namizəd tapılmadı');
    // Cavab yazılırsa eyni yazışma zəncirinə bağlanır (namizədin poçtunda bir mövzu kimi görünür)
    const replyTo = req.body?.reply_to_id ? one('SELECT message_id FROM emails WHERE id = ? AND company_id = ?', req.body.reply_to_id, req.companyId)?.message_id : null;
    const out = await email.sendEmail({ to: c.email, subject: req.body?.subject, body: req.body?.body, companyId: req.companyId, candidateId: c.id, related: req.body?.related ? String(req.body.related).slice(0, 60) : 'manual', userId: req.user.id, inReplyTo: replyTo || email.lastOutgoing(req.companyId, c.id) });
    audit(req, 'email.send', 'candidate', c.id, { subject: req.body?.subject });
    res.json(out);
  }));

  // ---------- AI HR Assistant ----------
  r.post('/assistant/chat', aiLimiter, wrap(async (req, res) => res.json(await assistant.chat({ companyId: req.companyId, user: req.user, conversationId: req.body?.conversation_id, message: req.body?.message }))));
  r.get('/assistant/conversations/:id', (req, res) => res.json(assistant.conversation(req.companyId, req.user.id, req.params.id)));
  r.get('/assistant/actions', (req, res) => res.json(assistant.listPending(req.companyId)));
  r.post('/assistant/actions/:id', requireRole('hr'), wrap(async (req, res) => {
    const out = await assistant.decideAction({ companyId: req.companyId, user: req.user, actionId: req.params.id, approve: req.body?.approve === true });
    audit(req, `assistant.action.${out.status}`, 'pending_action', req.params.id);
    res.json(out);
  }));
  r.get('/tasks', (req, res) => res.json(all('SELECT * FROM hr_tasks WHERE company_id = ? ORDER BY status, due_date', req.companyId)));
  r.post('/tasks/:id/done', requireRole('hr'), (req, res) => { run("UPDATE hr_tasks SET status = 'done' WHERE id = ? AND company_id = ?", req.params.id, req.companyId); res.json({ ok: true }); });

  // ---------- Analitika ----------
  r.get('/analytics', (req, res) => res.json(analytics.metrics(req.companyId, req.query)));
  r.post('/analytics/insights', aiLimiter, wrap(async (req, res) => res.json(await analytics.insights({ companyId: req.companyId, userId: req.user.id, filters: req.body || {} }))));
  r.get('/analytics/filters', (req, res) => res.json({
    departments: all('SELECT DISTINCT department FROM vacancies WHERE company_id = ? AND department IS NOT NULL', req.companyId).map((x) => x.department),
    sources: all('SELECT DISTINCT source FROM applications WHERE company_id = ? AND source IS NOT NULL', req.companyId).map((x) => x.source),
    recruiters: all('SELECT id, name FROM users WHERE company_id = ?', req.companyId),
    vacancies: all('SELECT id, title FROM vacancies WHERE company_id = ?', req.companyId),
  }));

  return r;
}

export function errorHandler(err, req, res, _next) {
  const status = err instanceof HttpError || err instanceof AIError ? err.status : err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE' ? 413 : 500;
  if (status >= 500) console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, err);
  // Gözlənilməz xətaların mətni gizlədilir; bilərəkdən atılan (HttpError/AIError) mesajlar istifadəçiyə göstərilir
  const known = err instanceof HttpError || err instanceof AIError;
  res.status(status).json({ error: status >= 500 && !known ? 'Server xətası' : err.message, code: known ? err.code || null : null });
}
