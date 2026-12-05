// 3.2 AI Voice Interview və 3.3 AI Video Interview.
// Namizəd hər suala səs (və ya video) ilə cavab verir. YALNIZ səs yazısı mətnə çevrilir və məzmun üzrə qiymətləndirilir;
// video yalnız HR-ın baxması üçün saxlanılır, heç vaxt AI-a göndərilmir. Üz ifadəsi, səs tonu, aksent, emosiya qiymətləndirilmir.
import fs from 'node:fs';
import path from 'node:path';
import { aiCall, aiTranscribe } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { config } from '../config.js';
import { one, all, run, id, json, mediaDir } from '../db.js';
import { sha256 } from '../auth.js';
import { fail, shortId, toDate } from './common.js';

const EXT = (mime) => (/webm/.test(mime) ? 'webm' : /ogg/.test(mime) ? 'ogg' : /mp4/.test(mime) ? 'mp4' : /mpeg|mp3/.test(mime) ? 'mp3' : /wav/.test(mime) ? 'wav' : 'bin');
export const MEDIA_MIME = /^(audio|video)\/(webm|ogg|mp4|mpeg|wav|x-wav|mp3|x-m4a)(;.*)?$/i;

function interviewByToken(token) {
  const iv = one('SELECT * FROM interviews WHERE token_hash = ?', sha256(String(token)));
  if (!iv) throw fail('Müsahibə linki etibarsızdır', 404);
  if (iv.status === 'cancelled') throw fail('Bu müsahibə ləğv edilib', 410);
  if (iv.status !== 'completed' && iv.expires_at && new Date(iv.expires_at) < new Date()) throw fail('Müsahibə linkinin müddəti bitib', 410);
  if (!iv.consent_at) throw fail('Əvvəlcə razılıq verilməlidir', 409);
  if (iv.status === 'completed') throw fail('Müsahibə artıq tamamlanıb', 409);
  if (iv.mode === 'text') throw fail('Bu müsahibə yazılı formatdadır', 400);
  return iv;
}

function saveFile(companyId, ivId, mid, buffer, mime) {
  const dir = path.join(mediaDir, companyId, ivId);
  fs.mkdirSync(dir, { recursive: true });
  const rel = path.join(companyId, ivId, `${mid}.${EXT(mime)}`);
  fs.writeFileSync(path.join(mediaDir, rel), buffer);
  return rel;
}

function removeFile(rel) {
  try { fs.unlinkSync(path.join(mediaDir, rel)); } catch { /* artıq yoxdur */ }
}

const FOLLOWUP_SCHEMA = S.obj({
  needed: S.bool('Cavab natamam, ümumi və ya sübutsuzdursa true'),
  question: S.str('Bir qısa dəqiqləşdirici sual (needed=false olduqda boş)'),
});

/**
 * Namizədin bir suala səs/video cavabı.
 * @returns {{ transcript: string|null, transcript_status: string, followup: object|null }}
 */
export async function saveAnswerMedia({ token, questionId, audio, video, durationSec }) {
  const iv = interviewByToken(token);
  const questions = json(iv.questions, []);
  const q = questions.find((x) => x.id === questionId);
  if (!q) throw fail('Sual tapılmadı', 404);
  if (!audio?.buffer?.length) throw fail('Səs yazısı boşdur', 400);
  if (!MEDIA_MIME.test(audio.mimetype || '')) throw fail('Dəstəklənməyən səs formatı', 415);
  if (iv.mode === 'video' && video && !MEDIA_MIME.test(video.mimetype || '')) throw fail('Dəstəklənməyən video formatı', 415);
  const limit = iv.answer_limit_sec || 180;
  const dur = Math.max(0, Math.min(Number(durationSec) || 0, 3600));
  if (dur > limit + 15) throw fail(`Cavab müddəti limiti (${limit} san) keçilib`, 400);

  // Eyni suala təkrar yazı — köhnə faylları əvəz et
  for (const old of all('SELECT id, path FROM interview_media WHERE interview_id = ? AND question_id = ?', iv.id, questionId)) {
    removeFile(old.path);
    run('DELETE FROM interview_media WHERE id = ?', old.id);
  }
  const audioId = id('med');
  run('INSERT INTO interview_media (id, company_id, interview_id, question_id, kind, path, mime, size, duration_sec) VALUES (?,?,?,?,?,?,?,?,?)',
    audioId, iv.company_id, iv.id, questionId, 'audio', saveFile(iv.company_id, iv.id, audioId, audio.buffer, audio.mimetype), audio.mimetype, audio.buffer.length, dur);
  if (iv.mode === 'video' && video?.buffer?.length) {
    const videoId = id('med');
    run('INSERT INTO interview_media (id, company_id, interview_id, question_id, kind, path, mime, size, duration_sec, transcript_status) VALUES (?,?,?,?,?,?,?,?,?,?)',
      videoId, iv.company_id, iv.id, questionId, 'video', saveFile(iv.company_id, iv.id, videoId, video.buffer, video.mimetype), video.mimetype, video.buffer.length, dur, 'not_applicable');
  }

  const transcript = await transcribeMedia(iv, audioId, audio.buffer, audio.mimetype);
  const followup = transcript ? await maybeFollowup(iv, q, transcript) : null;
  return { transcript, transcript_status: transcript === null ? 'failed' : 'done', followup };
}

async function transcribeMedia(iv, mediaId, buffer, mime) {
  try {
    const out = await aiTranscribe({ companyId: iv.company_id, buffer, mimeType: mime, language: iv.language || 'az', ref: iv.id });
    run("UPDATE interview_media SET transcript = ?, transcript_status = 'done' WHERE id = ?", out.text, mediaId);
    setAnswer(iv.id, one('SELECT question_id FROM interview_media WHERE id = ?', mediaId).question_id, out.text);
    return out.text;
  } catch (e) {
    run("UPDATE interview_media SET transcript_status = 'failed' WHERE id = ?", mediaId);
    run('INSERT INTO audit_logs (company_id, action, entity, entity_id, meta) VALUES (?,?,?,?,?)', iv.company_id, 'interview.transcribe_failed', 'interview', iv.id, JSON.stringify({ error: e.message }));
    setAnswer(iv.id, one('SELECT question_id FROM interview_media WHERE id = ?', mediaId).question_id, '');
    return null;
  }
}

function setAnswer(ivId, questionId, text) {
  const answers = json(one('SELECT answers FROM interviews WHERE id = ?', ivId).answers, []).filter((a) => a.question_id !== questionId);
  answers.push({ question_id: questionId, answer: String(text || '').slice(0, 8000), media: true });
  run('UPDATE interviews SET answers = ? WHERE id = ?', JSON.stringify(answers), ivId);
}

// Əvvəlki cavaba əsasən əlavə (dəqiqləşdirici) sual. Yalnız əsas suallara, max_followups limiti daxilində.
async function maybeFollowup(iv, q, transcript) {
  const questions = json(one('SELECT questions FROM interviews WHERE id = ?', iv.id).questions, []);
  const used = questions.filter((x) => x.followup_of).length;
  if (q.followup_of || used >= (iv.max_followups || 0)) return null;
  if (questions.some((x) => x.followup_of === q.id)) return null;
  try {
    const lang = iv.language === 'en' ? 'ingilis' : iv.language === 'ru' ? 'rus' : 'Azərbaycan';
    const { data } = await aiCall({
      companyId: iv.company_id, service: 'followup', tier: 'fast', ref: iv.id, maxTokens: 600,
      system: `Sən struktur müsahibə aparan müsahibəçisən. Namizədin cavabı ümumi, natamam və ya konkret nümunəsizdirsə, BİR qısa dəqiqləşdirici sual ver (${lang} dilində). Cavab kifayətdirsə needed=false. Şəxsi həyat, yaş, ailə, sağlamlıq, din, siyasi baxış haqqında sual VERMƏ. Səs tonu və ya danışıq tərzi barədə heç nə soruşma.`,
      prompt: `SUAL: ${q.question}\nCAVAB (səsdən mətnə): ${transcript.slice(0, 6000)}`,
      schema: FOLLOWUP_SCHEMA,
    });
    if (!data.needed || !data.question.trim()) return null;
    const fq = { id: shortId(), category: q.category, question: data.question.trim().slice(0, 600), followup_of: q.id };
    const idx = questions.findIndex((x) => x.id === q.id);
    questions.splice(idx + 1, 0, fq);
    run('UPDATE interviews SET questions = ? WHERE id = ?', JSON.stringify(questions), iv.id);
    return fq;
  } catch {
    return null; // əlavə sual mümkün olmasa, müsahibə əsas suallarla davam edir
  }
}

// HR paneli: yenidən transkripsiya (məs. əvvəlki cəhd xəta verdisə)
export async function retranscribe(companyId, interviewId, mediaId) {
  const m = one("SELECT * FROM interview_media WHERE id = ? AND company_id = ? AND interview_id = ? AND kind = 'audio'", mediaId, companyId, interviewId);
  if (!m) throw fail('Səs yazısı tapılmadı', 404);
  const iv = one('SELECT * FROM interviews WHERE id = ?', interviewId);
  const buf = fs.readFileSync(path.join(mediaDir, m.path));
  const text = await transcribeMedia(iv, m.id, buf, m.mime);
  if (text === null) throw fail('Transkripsiya alınmadı. AI provayderini yoxlayın.', 502);
  return { transcript: text };
}

export function listMedia(companyId, interviewId) {
  return all('SELECT id, question_id, kind, mime, size, duration_sec, transcript, transcript_status, created_at FROM interview_media WHERE company_id = ? AND interview_id = ? ORDER BY created_at', companyId, interviewId);
}

// Fayl yaddaşdan verilir (LiteSpeed axın problemi); video irəli çəkmə üçün Range dəstəyi
export function sendMedia(req, res, companyId, interviewId, mediaId) {
  const m = one('SELECT * FROM interview_media WHERE id = ? AND company_id = ? AND interview_id = ?', mediaId, companyId, interviewId);
  if (!m) throw fail('Fayl tapılmadı', 404);
  let buf;
  try { buf = fs.readFileSync(path.join(mediaDir, m.path)); } catch { throw fail('Fayl silinib (saxlama müddəti bitib)', 410); }
  res.set('Content-Type', m.mime.split(';')[0]);
  res.set('Accept-Ranges', 'bytes');
  res.set('Cache-Control', 'private, no-store');
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = Math.min(range[2] ? Number(range[2]) : buf.length - 1, buf.length - 1);
    if (start >= buf.length || start > end) return res.status(416).set('Content-Range', `bytes */${buf.length}`).end();
    res.status(206).set('Content-Range', `bytes ${start}-${end}/${buf.length}`);
    return res.end(buf.subarray(start, end + 1));
  }
  res.end(buf);
}

export function deleteMediaForInterviews(ivIds) {
  for (const ivId of ivIds) {
    for (const m of all('SELECT path FROM interview_media WHERE interview_id = ?', ivId)) removeFile(m.path);
    const iv = one('SELECT company_id FROM interviews WHERE id = ?', ivId);
    if (iv) try { fs.rmSync(path.join(mediaDir, iv.company_id, ivId), { recursive: true, force: true }); } catch { /* */ }
  }
}

export function deleteMediaForCandidate(companyId, candidateId) {
  deleteMediaForInterviews(all('SELECT id FROM interviews WHERE company_id = ? AND candidate_id = ?', companyId, candidateId).map((x) => x.id));
}

// Saxlama müddəti bitmiş səs/video faylları silinir (transkript və hesabat qalır)
export function cleanupExpiredMedia() {
  const cutoff = new Date(Date.now() - config.media.retentionDays * 86400000);
  let removed = 0;
  for (const m of all("SELECT id, path, created_at FROM interview_media WHERE path != ''")) {
    if (toDate(m.created_at) < cutoff) {
      removeFile(m.path);
      run("UPDATE interview_media SET path = '', size = 0 WHERE id = ?", m.id);
      removed++;
    }
  }
  return removed;
}
