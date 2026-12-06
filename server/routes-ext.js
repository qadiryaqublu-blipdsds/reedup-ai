// P2/P3 HTTP marşrutları. Namizəd/işçi tərəfli (token ilə) və HR paneli (sessiya ilə) endpoint-ləri.
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { audit, one } from './db.js';
import { requireRole, HttpError } from './auth.js';
import * as media from './modules/media.js';
import * as iv from './modules/interviews.js';
import * as livekit from './modules/livekit.js';
import * as asm from './modules/assessments.js';
import * as comp from './modules/competency.js';
import * as salary from './modules/salary.js';
import * as refs from './modules/references.js';
import * as auto from './modules/automation.js';
import * as emp from './modules/employees.js';
import * as trn from './modules/training.js';
import * as perf from './modules/performance.js';
import * as exit from './modules/exit.js';
import * as career from './modules/career.js';
import * as leave from './modules/leave.js';
import * as risk from './modules/risk.js';
import * as demo from './modules/demo.js';
import * as whatsapp from './modules/whatsapp.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const publicLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const aiPublicLimiter = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false });
const aiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.media.maxUploadMb * 1024 * 1024, files: 2 },
  fileFilter: (_req, f, cb) => cb(null, media.MEDIA_MIME.test(f.mimetype || '')),
});
const hr = requireRole('hr');
const b = (req) => req.body || {};

// ---------- Public (token) ----------
export function mountPublic(r) {
  r.get('/webhooks/whatsapp', (req, res, next) => {
    try {
      res.type('text/plain').send(whatsapp.verifyWebhookToken(req.query['hub.mode'], req.query['hub.verify_token'], req.query['hub.challenge']));
    } catch (e) { next(e); }
  });
  r.post('/webhooks/whatsapp', wrap(async (req, res) => {
    if (!whatsapp.validSignature(req.rawBody, req.get('x-hub-signature-256'))) throw new HttpError(401, 'WhatsApp webhook imzası yanlışdır');
    await whatsapp.receiveWebhook(req.body);
    res.status(200).send('EVENT_RECEIVED');
  }));
  r.post('/webhooks/livekit', wrap(async (req, res) => {
    const event = await livekit.verifyWebhook(req.rawBody?.toString('utf8'), req.get('authorization'));
    iv.handleLiveKitEvent(event);
    res.status(200).send('EVENT_RECEIVED');
  }));

  // Səsli/video müsahibə cavabı
  r.post('/public/interviews/:token/media', aiPublicLimiter, mediaUpload.fields([{ name: 'audio', maxCount: 1 }, { name: 'video', maxCount: 1 }]), wrap(async (req, res) => {
    res.json(await media.saveAnswerMedia({ token: req.params.token, questionId: b(req).question_id, audio: req.files?.audio?.[0], video: req.files?.video?.[0], durationSec: b(req).duration_sec }));
  }));

  // Psixometrik test
  r.get('/public/tests/:token', publicLimiter, wrap(async (req, res) => res.json(asm.publicTest(req.params.token))));
  r.post('/public/tests/:token/start', publicLimiter, wrap(async (req, res) => { if (b(req).accept !== true) throw new HttpError(400, 'Razılıq tələb olunur'); res.json(asm.startTest(req.params.token)); }));
  r.put('/public/tests/:token/answers', publicLimiter, wrap(async (req, res) => res.json(asm.saveTestAnswers(req.params.token, b(req).answers))));
  r.post('/public/tests/:token/submit', publicLimiter, wrap(async (req, res) => res.json(asm.submitTest(req.params.token, b(req).answers))));

  // İşçi bilik testi
  r.get('/public/knowledge/:token', publicLimiter, wrap(async (req, res) => res.json(trn.publicKnowledgeTest(req.params.token))));
  r.post('/public/knowledge/:token/start', publicLimiter, wrap(async (req, res) => res.json(trn.startKnowledgeTest(req.params.token))));
  r.put('/public/knowledge/:token/answers', publicLimiter, wrap(async (req, res) => res.json(trn.saveAttemptAnswers(req.params.token, b(req).answers))));
  r.post('/public/knowledge/:token/submit', publicLimiter, wrap(async (req, res) => res.json(trn.submitAttempt(req.params.token, b(req).answers))));

  // Referans: namizəd razılığı və referans şəxsin forması
  r.get('/public/references/:token', publicLimiter, wrap(async (req, res) => res.json(refs.publicReference(req.params.token))));
  r.post('/public/references/:token/candidate', publicLimiter, wrap(async (req, res) => res.json(refs.candidateDecision(req.params.token, b(req).accept === true))));
  r.post('/public/references/:token/consent', publicLimiter, wrap(async (req, res) => { if (b(req).accept !== true) throw new HttpError(400, 'Razılıq tələb olunur'); res.json(refs.refereeConsent(req.params.token)); }));
  r.post('/public/references/:token/submit', publicLimiter, wrap(async (req, res) => res.json(refs.refereeSubmit(req.params.token, b(req).answers))));

  // Exit interview
  r.get('/public/exit/:token', publicLimiter, wrap(async (req, res) => res.json(exit.publicExit(req.params.token))));
  r.post('/public/exit/:token/consent', publicLimiter, wrap(async (req, res) => { if (b(req).accept !== true) throw new HttpError(400, 'Razılıq tələb olunur'); res.json(exit.exitConsent(req.params.token)); }));
  r.put('/public/exit/:token/answers', publicLimiter, wrap(async (req, res) => res.json(exit.saveExitAnswers(req.params.token, b(req)))));
  r.post('/public/exit/:token/transcribe', aiPublicLimiter, mediaUpload.single('audio'), wrap(async (req, res) => res.json(await exit.exitTranscribe(req.params.token, req.file))));
  r.post('/public/exit/:token/submit', publicLimiter, wrap(async (req, res) => res.json(await exit.submitExit(req.params.token, b(req)))));

  // Karyera köməkçisi və müsahibəyə hazırlıq
  // İşçinin məzuniyyət səhifəsi (/m/:token)
  r.get('/public/leave/:token', publicLimiter, wrap(async (req, res) => res.json(leave.publicLeave(req.params.token))));
  r.post('/public/leave/:token/requests', publicLimiter, wrap(async (req, res) => res.status(201).json(leave.requestLeave(req.params.token, b(req)))));
  r.post('/public/leave/:token/requests/:rid/cancel', publicLimiter, wrap(async (req, res) => res.json(leave.cancelOwnRequest(req.params.token, req.params.rid))));
  r.get('/public/career/:token', publicLimiter, wrap(async (req, res) => res.json(career.publicCareer(req.params.token))));
  r.post('/public/career/:token/consent', publicLimiter, wrap(async (req, res) => { if (b(req).accept !== true) throw new HttpError(400, 'Razılıq tələb olunur'); res.json(career.careerConsent(req.params.token, { matching: b(req).matching })); }));
  r.post('/public/career/:token/matching', publicLimiter, wrap(async (req, res) => res.json(career.careerConsent(req.params.token, { matching: b(req).matching === true }))));
  r.post('/public/career/:token/analyze', aiPublicLimiter, wrap(async (req, res) => res.json(await career.analyzeCV(req.params.token, { vacancyId: b(req).vacancy_id, role: b(req).role }))));
  r.post('/public/career/:token/rewrite', aiPublicLimiter, wrap(async (req, res) => res.json(await career.rewriteCV(req.params.token, { role: b(req).role, extra: b(req).extra }))));
  r.post('/public/career/:token/plan', aiPublicLimiter, wrap(async (req, res) => res.json(await career.careerPlan(req.params.token, { goal: b(req).goal }))));
  r.post('/public/career/:token/prep', aiPublicLimiter, wrap(async (req, res) => res.json(await career.startPrep(req.params.token, { vacancyId: b(req).vacancy_id, role: b(req).role, language: b(req).language, count: b(req).count }))));
  r.get('/public/career/:token/prep/:sid', publicLimiter, wrap(async (req, res) => res.json(career.getPrep(req.params.token, req.params.sid))));
  r.post('/public/career/:token/transcribe', aiPublicLimiter, mediaUpload.single('audio'), wrap(async (req, res) => res.json(await career.prepTranscribe(req.params.token, req.file))));
  r.post('/public/career/:token/prep/:sid/finish', aiPublicLimiter, wrap(async (req, res) => res.json(await career.finishPrep(req.params.token, req.params.sid, b(req).answers))));
}

// ---------- HR paneli (sessiya) ----------
export function mountPrivate(r) {
  // Test (demo) məlumatları — real namizəd olmadan modulları sınamaq üçün; sonra bir düymə ilə silinir
  r.get('/demo', (req, res) => res.json(demo.demoStatus(req.companyId)));
  r.post('/demo', hr, wrap(async (req, res) => {
    const out = demo.seedDemo(req.companyId, req.user.id);
    audit(req, 'demo.seed', 'company', req.companyId, out.counts);
    res.json(out);
  }));
  r.delete('/demo', hr, wrap(async (req, res) => {
    const out = demo.clearDemo(req.companyId);
    audit(req, 'demo.clear', 'company', req.companyId, out);
    res.json(out);
  }));

  // Səsli/video müsahibə: media fayllar və yenidən transkripsiya
  r.get('/interviews/:id/media/:mid', wrap(async (req, res) => media.sendMedia(req, res, req.companyId, req.params.id, req.params.mid)));
  r.post('/interviews/:id/media/:mid/transcribe', hr, aiLimiter, wrap(async (req, res) => res.json(await media.retranscribe(req.companyId, req.params.id, req.params.mid))));

  // Psixometrik testlər
  r.get('/assessments/meta', (_req, res) => res.json({ dimensions: asm.DIMENSIONS, note: asm.VALIDATION_NOTE }));
  r.get('/assessments/tests', (req, res) => res.json(asm.listTests(req.companyId)));
  r.get('/assessments/tests/:id', (req, res) => res.json(asm.getTest(req.companyId, req.params.id)));
  r.post('/assessments/tests/generate', hr, aiLimiter, wrap(async (req, res) => res.json(await asm.generateTest({ companyId: req.companyId, userId: req.user.id, vacancyId: b(req).vacancy_id, role: b(req).role, dimensions: b(req).dimensions, count: b(req).count, timeLimitMin: b(req).time_limit_min }))));
  r.put('/assessments/tests/:id', hr, (req, res) => res.json(asm.updateTest(req.companyId, req.params.id, b(req))));
  r.post('/assessments/tests/:id/approve', hr, (req, res) => { const t = asm.approveTest(req.companyId, req.user.id, req.params.id); audit(req, 'assessment.approve', 'assessment_test', t.id); res.json(t); });
  r.delete('/assessments/tests/:id', hr, (req, res) => res.json(asm.archiveTest(req.companyId, req.params.id)));
  r.get('/assessments/tests/:id/compare', (req, res) => res.json(asm.compare(req.companyId, req.params.id, req.query.vacancy_id || null)));
  r.get('/assessments/invites', (req, res) => res.json(asm.listInvites(req.companyId, { testId: req.query.test_id, candidateId: req.query.candidate_id })));
  r.get('/assessments/invites/:id', (req, res, next) => { const x = asm.getInvite(req.companyId, req.params.id); x ? res.json(x) : next(new HttpError(404, 'Tapılmadı')); });
  r.post('/assessments/invites', hr, (req, res) => { const out = asm.createInvite({ companyId: req.companyId, userId: req.user.id, testId: b(req).test_id, candidateId: b(req).candidate_id, vacancyId: b(req).vacancy_id || null, expiresDays: b(req).expires_days }); audit(req, 'assessment.invite', 'assessment_invite', out.invite.id); res.status(201).json(out); });
  r.post('/assessments/invites/:id/cancel', hr, (req, res) => res.json(asm.cancelInvite(req.companyId, req.user.id, req.params.id)));

  // Kompetensiya xəritəsi
  r.get('/competency', (req, res) => res.json({ competencies: comp.COMPETENCIES, maps: comp.listMaps(req.companyId) }));
  r.get('/competency/:id', (req, res, next) => { const m = comp.getMap(req.companyId, req.params.id); m ? res.json(m) : next(new HttpError(404, 'Tapılmadı')); });
  r.get('/candidates/:id/competency', (req, res) => res.json(comp.latestMap(req.companyId, req.params.id)));
  r.post('/candidates/:id/competency', hr, aiLimiter, wrap(async (req, res) => res.json(await comp.buildMap({ companyId: req.companyId, userId: req.user.id, candidateId: req.params.id, vacancyId: b(req).vacancy_id || null }))));
  r.get('/candidates/:id/evidence', (req, res) => { const e = comp.gatherEvidence(req.companyId, req.params.id); res.json({ sources: e.sources }); });

  // Əməkhaqqı
  r.get('/salary/bands', (req, res) => res.json(salary.listBands(req.companyId)));
  r.post('/salary/bands', hr, (req, res) => { const x = salary.saveBand(req.companyId, req.user.id, b(req)); audit(req, 'salary.band_create', 'salary_band', x.id); res.status(201).json(x); });
  r.put('/salary/bands/:id', hr, (req, res) => res.json(salary.saveBand(req.companyId, req.user.id, b(req), req.params.id)));
  r.delete('/salary/bands/:id', hr, (req, res) => res.json(salary.deleteBand(req.companyId, req.params.id)));
  r.get('/salary/recommend', (req, res) => res.json(salary.recommend(req.companyId, { vacancyId: req.query.vacancy_id, candidateId: req.query.candidate_id || null })));
  r.post('/salary/explain', hr, aiLimiter, wrap(async (req, res) => res.json(await salary.explain({ companyId: req.companyId, userId: req.user.id, vacancyId: b(req).vacancy_id, candidateId: b(req).candidate_id || null }))));
  r.get('/salary/budget', (req, res) => res.json(salary.budget(req.companyId)));
  r.put('/applications/:id/offer', hr, (req, res) => { const a = salary.setOffer(req.companyId, req.params.id, b(req)); audit(req, 'application.offer_amount', 'application', a.id, { amount: a.offer_amount }); res.json(a); });

  // Referans yoxlaması
  r.get('/references', (req, res) => res.json(refs.listReferences(req.companyId, { candidateId: req.query.candidate_id })));
  r.get('/references/:id', (req, res, next) => { const x = refs.getReference(req.companyId, req.params.id); x ? res.json(x) : next(new HttpError(404, 'Tapılmadı')); });
  r.post('/references', hr, (req, res) => { const out = refs.createReference({ companyId: req.companyId, userId: req.user.id, candidateId: b(req).candidate_id, vacancyId: b(req).vacancy_id || null, referee: b(req).referee, consentMethod: b(req).consent_method, attestation: b(req).attestation === true, expiresDays: b(req).expires_days }); audit(req, 'reference.create', 'reference', out.reference.id, { consent: b(req).consent_method }); res.status(201).json(out); });
  r.post('/references/:id/tailor', hr, aiLimiter, wrap(async (req, res) => res.json(await refs.tailorQuestions({ companyId: req.companyId, userId: req.user.id, refId: req.params.id }))));
  r.put('/references/:id/questions', hr, (req, res) => res.json(refs.updateQuestions(req.companyId, req.params.id, b(req).questions)));
  r.post('/references/:id/send', hr, wrap(async (req, res) => { const out = await refs.sendToReferee({ companyId: req.companyId, userId: req.user.id, refId: req.params.id, sendEmail: b(req).send_email === true, message: b(req).message }); audit(req, 'reference.send', 'reference', req.params.id, { emailed: out.emailed }); res.json(out); }));
  r.post('/references/:id/report', hr, aiLimiter, wrap(async (req, res) => res.json(await refs.generateReport({ companyId: req.companyId, userId: req.user.id, refId: req.params.id }))));
  r.post('/references/:id/cancel', hr, (req, res) => res.json(refs.cancelReference(req.companyId, req.params.id)));

  // Avtomatlaşdırma agenti və bildirişlər
  r.get('/automation', (req, res) => res.json(auto.getRules(req.companyId)));
  r.put('/automation/rules/:rule', requireRole('owner'), (req, res) => { const out = auto.setRule(req.companyId, req.user.id, req.params.rule, b(req)); audit(req, 'automation.rule', 'automation', req.params.rule, { enabled: !!b(req).enabled }); res.json(out); });
  r.post('/automation/pause', requireRole('owner'), (req, res) => { audit(req, b(req).paused ? 'automation.pause' : 'automation.resume', 'automation', req.companyId); res.json(auto.setPaused(req.companyId, b(req).paused === true)); });
  r.post('/automation/run', hr, wrap(async (req, res) => { audit(req, 'automation.run', 'automation', req.companyId); res.json(await auto.runCompany(req.companyId, 'manual')); }));
  r.get('/notifications', (req, res) => res.json(auto.listNotifications(req.companyId, { unread: req.query.unread === '1' })));
  r.post('/notifications/read', (req, res) => res.json(auto.markRead(req.companyId, b(req).id || null)));

  // Məzuniyyət
  r.get('/leave', (req, res) => res.json(leave.overview(req.companyId)));
  r.put('/leave/settings', requireRole('owner'), (req, res) => { const out = leave.setDefault(req.companyId, b(req).default_days); audit(req, 'leave.settings', 'company', req.companyId, out); res.json(out); });
  r.get('/leave/employees/:id', (req, res) => res.json(leave.employeeLeave(req.companyId, req.params.id)));
  r.put('/leave/employees/:id', hr, (req, res) => { const out = leave.setEmployeeSettings(req.companyId, req.params.id, b(req)); audit(req, 'leave.employee_settings', 'employee', req.params.id, { days_per_year: b(req).days_per_year ?? null, carryover: b(req).carryover ?? null }); res.json(out); });
  r.post('/leave/employees/:id/link', hr, (req, res) => { const out = leave.createLink(req.companyId, req.user.id, req.params.id); audit(req, 'leave.link', 'employee', req.params.id); res.status(201).json(out); });
  r.post('/leave/employees/:id/link/revoke', hr, (req, res) => { audit(req, 'leave.link_revoke', 'employee', req.params.id); res.json(leave.revokeLinks(req.companyId, req.params.id)); });
  r.post('/leave/records', hr, (req, res) => { const out = leave.addRecord(req.companyId, req.user.id, b(req)); audit(req, 'leave.create', 'leave_record', out.id, { employee: out.employee_id, days: out.days, type: out.type }); res.status(201).json(out); });
  r.post('/leave/records/:id/decision', hr, (req, res) => { const out = leave.decide(req.companyId, req.user.id, req.params.id, b(req).status, b(req).note); audit(req, `leave.${out.status}`, 'leave_record', out.id); res.json(out); });
  r.delete('/leave/records/:id', hr, (req, res) => { audit(req, 'leave.delete', 'leave_record', req.params.id); res.json(leave.deleteRecord(req.companyId, req.params.id)); });

  // İşçilər və onboarding
  r.get('/employees', (req, res) => res.json({ employees: emp.listEmployees(req.companyId, { status: req.query.status }), hired_pending: emp.hiredWithoutEmployee(req.companyId) }));
  r.get('/employees/onboarding', (req, res) => res.json(emp.onboardingDashboard(req.companyId)));
  r.get('/employees/:id', (req, res) => res.json(emp.getEmployee(req.companyId, req.params.id)));
  r.post('/employees', hr, (req, res) => { const e = emp.saveEmployee(req.companyId, req.user.id, b(req)); audit(req, 'employee.create', 'employee', e.id); res.status(201).json(e); });
  r.post('/employees/from-application/:id', hr, (req, res) => { const e = emp.fromApplication(req.companyId, req.user.id, req.params.id, b(req)); audit(req, 'employee.create', 'employee', e.id, { application: req.params.id }); res.status(201).json(e); });
  r.put('/employees/:id', hr, (req, res) => res.json(emp.saveEmployee(req.companyId, req.user.id, b(req), req.params.id)));
  r.post('/employees/:id/left', hr, (req, res) => { audit(req, 'employee.left', 'employee', req.params.id); res.json(emp.markLeft(req.companyId, req.params.id, b(req).left_at)); });
  r.delete('/employees/:id', hr, (req, res) => { audit(req, 'employee.delete', 'employee', req.params.id); res.json(emp.deleteEmployee(req.companyId, req.params.id)); });
  r.post('/employees/:id/onboarding', hr, aiLimiter, wrap(async (req, res) => res.json(await emp.generateOnboarding({ companyId: req.companyId, userId: req.user.id, employeeId: req.params.id, notes: b(req).notes }))));
  r.put('/employees/:id/onboarding', hr, (req, res) => res.json(emp.updateOnboarding(req.companyId, req.params.id, b(req))));
  r.post('/employees/:id/onboarding/evaluate', hr, aiLimiter, wrap(async (req, res) => res.json(await emp.evaluateOnboarding({ companyId: req.companyId, userId: req.user.id, employeeId: req.params.id, managerNotes: b(req).manager_notes }))));

  // Təlim
  r.get('/training', (req, res) => res.json({ materials: trn.listMaterials(req.companyId), tests: trn.listKnowledgeTests(req.companyId), plans: trn.listPlans(req.companyId), attempts: trn.listAttempts(req.companyId), recommendations: trn.recommendations(req.companyId) }));
  r.get('/training/materials/:id', (req, res) => res.json(trn.getMaterial(req.companyId, req.params.id)));
  r.post('/training/materials/generate', hr, aiLimiter, wrap(async (req, res) => res.json(await trn.generateMaterial({ ...b(req), companyId: req.companyId, userId: req.user.id }))));
  r.post('/training/materials', hr, (req, res) => res.status(201).json(trn.saveMaterial(req.companyId, req.user.id, b(req))));
  r.put('/training/materials/:id', hr, (req, res) => res.json(trn.saveMaterial(req.companyId, req.user.id, b(req), req.params.id)));
  r.delete('/training/materials/:id', hr, (req, res) => res.json(trn.deleteMaterial(req.companyId, req.params.id)));
  r.post('/training/materials/:id/test', hr, aiLimiter, wrap(async (req, res) => res.json(await trn.generateKnowledgeTest({ companyId: req.companyId, userId: req.user.id, materialId: req.params.id, count: b(req).count }))));
  r.get('/training/tests/:id', (req, res) => res.json(trn.getKnowledgeTest(req.companyId, req.params.id)));
  r.put('/training/tests/:id', hr, (req, res) => res.json(trn.updateKnowledgeTest(req.companyId, req.params.id, b(req))));
  r.post('/training/tests/:id/assign', hr, (req, res) => { const out = trn.assignTest({ companyId: req.companyId, userId: req.user.id, testId: req.params.id, employeeId: b(req).employee_id, expiresDays: b(req).expires_days }); audit(req, 'training.assign', 'knowledge_test', req.params.id, { employee: b(req).employee_id }); res.status(201).json(out); });
  r.post('/employees/:id/training-plan', hr, aiLimiter, wrap(async (req, res) => res.json(await trn.generatePlan({ companyId: req.companyId, userId: req.user.id, employeeId: req.params.id, focus: b(req).focus }))));
  r.get('/training/plans/:id', (req, res) => res.json(trn.getPlan(req.companyId, req.params.id)));
  r.put('/training/plans/:id/items/:item', hr, (req, res) => res.json(trn.updatePlanItem(req.companyId, req.params.id, req.params.item, b(req))));
  r.get('/employees/:id/training', (req, res) => res.json({ plans: trn.listPlans(req.companyId, { employeeId: req.params.id }), attempts: trn.listAttempts(req.companyId, { employeeId: req.params.id }), recommendations: trn.recommendations(req.companyId, req.params.id), history: trn.history(req.companyId, req.params.id) }));

  // Performans
  r.get('/employees/:id/performance', (req, res) => res.json({ goals: perf.listGoals(req.companyId, req.params.id), kpi: perf.kpiSummary(req.companyId, req.params.id), reviews: perf.listReviews(req.companyId, req.params.id) }));
  r.post('/employees/:id/goals', hr, (req, res) => res.json(perf.saveGoal(req.companyId, req.user.id, req.params.id, b(req))));
  r.put('/employees/:id/goals/:gid', hr, (req, res) => res.json(perf.saveGoal(req.companyId, req.user.id, req.params.id, b(req), req.params.gid)));
  r.delete('/employees/:id/goals/:gid', hr, (req, res) => res.json(perf.deleteGoal(req.companyId, req.params.id, req.params.gid)));
  r.post('/employees/:id/performance/analyze', hr, aiLimiter, wrap(async (req, res) => res.json(await perf.analyze({ companyId: req.companyId, userId: req.user.id, employeeId: req.params.id, period: b(req).period, managerNote: b(req).manager_note }))));
  r.get('/performance/reviews/:id', (req, res) => res.json(perf.getReview(req.companyId, req.params.id)));
  r.get('/performance/team', (req, res) => res.json(perf.teamReport(req.companyId, { department: req.query.department, manager: req.query.manager })));

  // Exit interview
  r.get('/exit', (req, res) => res.json(exit.listExits(req.companyId)));
  r.get('/exit/trends', (req, res) => res.json(exit.trends(req.companyId, { months: req.query.months })));
  r.post('/exit/trends/insights', hr, aiLimiter, wrap(async (req, res) => res.json(await exit.trendInsights({ companyId: req.companyId, userId: req.user.id, months: b(req).months }))));
  r.get('/exit/:id', (req, res) => res.json(exit.getExit(req.companyId, req.params.id)));
  r.post('/exit', hr, (req, res) => { const out = exit.createExit({ companyId: req.companyId, userId: req.user.id, employeeId: b(req).employee_id || null, department: b(req).department, position: b(req).position, anonymous: b(req).anonymous !== false, language: b(req).language, expiresDays: b(req).expires_days, markLeft: b(req).mark_left === true }); audit(req, 'exit.create', 'exit', out.exit.id); res.status(201).json(out); });
  r.post('/exit/:id/analyze', hr, aiLimiter, wrap(async (req, res) => res.json(await exit.analyzeExit(req.companyId, req.params.id, req.user.id))));
  r.post('/exit/:id/cancel', hr, (req, res) => res.json(exit.cancelExit(req.companyId, req.params.id)));

  // Karyera köməkçisi linkləri
  r.get('/career', (req, res) => res.json(career.listLinks(req.companyId)));
  r.post('/career', hr, (req, res) => { const out = career.createLink({ companyId: req.companyId, userId: req.user.id, candidateId: b(req).candidate_id, targetRole: b(req).target_role, expiresDays: b(req).expires_days, creditCap: b(req).credit_cap }); audit(req, 'career.create', 'career_link', out.career_link.id); res.status(201).json(out); });
  r.post('/career/:id/revoke', hr, (req, res) => res.json(career.revokeLink(req.companyId, req.params.id)));

  // Risk monitoru
  r.get('/risk', (req, res) => res.json(risk.monitor(req.companyId)));
  r.post('/risk/insights', aiLimiter, wrap(async (req, res) => res.json(await risk.insights({ companyId: req.companyId, userId: req.user.id }))));

  // Namizəd üzrə bütün P2 məlumatları (profil pəncərəsi üçün)
  r.get('/candidates/:id/p2', (req, res) => {
    if (!one('SELECT id FROM candidates WHERE id = ? AND company_id = ?', req.params.id, req.companyId)) throw new HttpError(404, 'Tapılmadı');
    res.json({ assessments: asm.listInvites(req.companyId, { candidateId: req.params.id }), references: refs.listReferences(req.companyId, { candidateId: req.params.id }), competency: comp.latestMap(req.companyId, req.params.id) });
  });

  // Ləğv: səsli/video müsahibə paketinin geri qaytarılması ilə
  r.post('/interviews/:id/cancel', hr, (req, res) => { const out = iv.cancelInterview(req.companyId, req.user.id, req.params.id); audit(req, 'interview.cancel', 'interview', req.params.id, { refunded: out.refunded }); res.json(out); });
}
