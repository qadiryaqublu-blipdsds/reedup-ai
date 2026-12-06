import crypto from 'node:crypto';
import { config } from '../config.js';
import { one, run, id, json } from '../db.js';
import { AIError } from '../ai/service.js';
import * as interviews from './interviews.js';

const yes = /^(bəli|beli|yes|y|razıyam|raziyam)$/i;
const no = /^(xeyr|yox|no|n)$/i;
const stop = /^(stop|dayandır|dayandir|imtina)$/i;

export function startLink(token) {
  if (!config.whatsapp.businessNumber) return null;
  return `https://wa.me/${config.whatsapp.businessNumber}?text=${encodeURIComponent(`START ${token}`)}`;
}

export function verifyWebhookToken(mode, token, challenge) {
  if (!config.whatsapp.verifyToken) throw new AIError('WhatsApp webhook doğrulama tokeni təyin edilməyib', { status: 503, code: 'whatsapp_not_configured' });
  if (mode !== 'subscribe' || token !== config.whatsapp.verifyToken) {
    throw new AIError('WhatsApp webhook doğrulaması uğursuz oldu', { status: 403 });
  }
  return String(challenge || '');
}

export function validSignature(rawBody, signature) {
  if (!config.whatsapp.appSecret || !Buffer.isBuffer(rawBody) || !signature) return false;
  const expected = `sha256=${crypto.createHmac('sha256', config.whatsapp.appSecret).update(rawBody).digest('hex')}`;
  const actualBuffer = Buffer.from(String(signature));
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

async function sendText(to, body) {
  const { accessToken, phoneNumberId, graphVersion } = config.whatsapp;
  if (!accessToken || !phoneNumberId) throw new AIError('WhatsApp Cloud API konfiqurasiya edilməyib', { status: 503, code: 'whatsapp_not_configured' });
  const response = await fetch(`https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { body, preview_url: false } }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new AIError(`WhatsApp mesajı göndərilmədi (${response.status}): ${detail}`, { status: 502, code: 'whatsapp_send_failed' });
  }
}

function messageText(message) {
  if (message.type === 'text') return String(message.text?.body || '').trim().slice(0, 8000);
  if (message.type === 'interactive') {
    return String(message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || '').trim().slice(0, 8000);
  }
  return '';
}

function sessionForSender(phoneNumberId, sender) {
  return one(
    "SELECT * FROM interview_channel_sessions WHERE channel = 'whatsapp' AND provider_id = ? AND recipient = ? AND state IN ('awaiting_consent','active')",
    phoneNumberId, sender,
  );
}

function nextQuestion(iv, answers) {
  const done = new Set(answers.map((answer) => answer.question_id));
  return json(iv.questions, []).find((question) => !done.has(question.id)) || null;
}

function copy(language) {
  if (language === 'en') return {
    consent: 'Reedup AI interview. Your answers will be stored for recruitment and analyzed by AI based only on their content; appearance, voice tone, and emotion are not evaluated. Reply “Yes” to continue or “No” to decline.',
    prompt: 'Reply “Yes” to continue or “No” to decline.',
    stopped: 'The interview has been stopped. We will not contact you further.',
    complete: 'Your answers have been received. Thank you — the employer will contact you about the next steps.',
    resumed: 'To continue, answer this question:',
    started: 'The interview is starting.',
  };
  if (language === 'ru') return {
    consent: 'Собеседование Reedup AI. Ваши ответы будут сохранены для подбора персонала и оценены ИИ только по содержанию; внешность, тон голоса и эмоции не оцениваются. Ответьте «Да», чтобы продолжить, или «Нет», чтобы отказаться.',
    prompt: 'Ответьте «Да», чтобы продолжить, или «Нет», чтобы отказаться.',
    stopped: 'Собеседование остановлено. Мы больше не будем связываться с вами.',
    complete: 'Ваши ответы получены. Спасибо — работодатель свяжется с вами по поводу дальнейших шагов.',
    resumed: 'Чтобы продолжить, ответьте на вопрос:',
    started: 'Собеседование начинается.',
  };
  return {
    consent: 'Reedup AI müsahibəsi. Cavablarınız yalnız işə qəbul məqsədilə saxlanacaq və AI tərəfindən cavab məzmunu üzrə təhlil ediləcək; görünüş, səs tonu və emosiya qiymətləndirilmir. Davam etmək üçün “Bəli”, imtina etmək üçün “Xeyr” yazın.',
    prompt: 'Davam etmək üçün “Bəli”, imtina etmək üçün “Xeyr” yazın.',
    stopped: 'Müsahibə dayandırıldı. Əlaqə saxlamayacağıq.',
    complete: 'Cavablarınız qəbul edildi. Təşəkkür edirik — işəgötürən nəticələrlə bağlı sizinlə əlaqə saxlayacaq.',
    resumed: 'Davam etmək üçün bu suala cavab verin:',
    started: 'Müsahibəyə başladıq.',
  };
}

function rememberEvent({ messageId, interviewId, action, questionId = null, payload = null }) {
  run(
    'INSERT OR IGNORE INTO interview_channel_events (id, channel, provider_event_id, interview_id, action, question_id, payload) VALUES (?,?,?,?,?,?,?)',
    id('whe'), 'whatsapp', messageId, interviewId, action, questionId, payload ? JSON.stringify(payload) : null,
  );
  return one('SELECT * FROM interview_channel_events WHERE provider_event_id = ?', messageId);
}

async function processEvent(event) {
  const payload = json(event.payload, {});
  const recipient = payload.recipient;
  const session = one('SELECT * FROM interview_channel_sessions WHERE interview_id = ?', event.interview_id);
  if (!session && !['complete', 'busy', 'wrong_recipient'].includes(event.action)) throw new AIError('WhatsApp müsahibə sessiyası tapılmadı', { status: 404 });

  if (event.action === 'start') {
    const iv = interviews.channelInterviewById(event.interview_id, 'whatsapp');
    if (session.state === 'active') {
      const question = nextQuestion(iv, json(iv.answers, []));
      await sendText(recipient, question ? `${copy(iv.language).resumed} ${question.question}` : copy(iv.language).complete);
    } else {
      await sendText(recipient, copy(iv.language).consent);
    }
  } else if (event.action === 'consent_yes') {
    const iv = interviews.acceptChannelConsent(event.interview_id, 'whatsapp');
    run("UPDATE interview_channel_sessions SET state = 'active', updated_at = datetime('now') WHERE interview_id = ?", iv.id);
    const question = nextQuestion(iv, json(iv.answers, []));
    if (!question) throw new AIError('Müsahibə sualları tapılmadı', { status: 409 });
    const index = json(iv.questions, []).findIndex((item) => item.id === question.id) + 1;
    await sendText(recipient, `${copy(iv.language).started} Sual ${index}/${json(iv.questions, []).length}: ${question.question}`);
  } else if (event.action === 'consent_no' || event.action === 'stop') {
    const iv = one('SELECT language, status FROM interviews WHERE id = ?', event.interview_id);
    if (iv.status !== 'cancelled') {
      interviews.channelInterviewById(event.interview_id, 'whatsapp');
      run("UPDATE interview_channel_sessions SET state = 'stopped', updated_at = datetime('now') WHERE interview_id = ?", event.interview_id);
      interviews.cancelInterview(session.company_id, null, event.interview_id);
    }
    await sendText(recipient, copy(iv.language).stopped);
  } else if (event.action === 'consent_prompt') {
    const iv = interviews.channelInterviewById(event.interview_id, 'whatsapp');
    await sendText(recipient, copy(iv.language).prompt);
  } else if (event.action === 'answer') {
    const iv = interviews.channelInterviewById(event.interview_id, 'whatsapp');
    if (iv.status === 'completed') {
      await sendText(recipient, copy(iv.language).complete);
    } else {
      const answer = String(payload.text || '').trim();
      const result = interviews.saveChannelAnswer(event.interview_id, 'whatsapp', event.question_id, answer);
      const question = nextQuestion({ questions: JSON.stringify(result.questions) }, result.answers);
      if (question) {
        await sendText(recipient, `${copy(iv.language).resumed} ${question.question}`);
      } else {
        interviews.completeChannelInterview(event.interview_id, 'whatsapp');
        run("UPDATE interview_channel_sessions SET state = 'completed', updated_at = datetime('now') WHERE interview_id = ?", event.interview_id);
        await sendText(recipient, copy(iv.language).complete);
      }
    }
  } else if (event.action === 'complete') {
    interviews.completeChannelInterview(event.interview_id, 'whatsapp');
    if (session) run("UPDATE interview_channel_sessions SET state = 'completed', updated_at = datetime('now') WHERE interview_id = ?", event.interview_id);
    const iv = interviews.channelInterviewById(event.interview_id, 'whatsapp');
    await sendText(recipient, copy(iv.language).complete);
  } else if (event.action === 'busy') {
    await sendText(recipient, 'Əvvəlki WhatsApp müsahibəsini tamamlayın və ya STOP yazaraq dayandırın.');
  } else if (event.action === 'wrong_recipient') {
    await sendText(recipient, 'Bu dəvət başqa WhatsApp hesabında aktivdir. İşəgötürənlə əlaqə saxlayın.');
  } else if (event.action === 'stopped') {
    await sendText(recipient, 'Bu müsahibə dayandırılıb. Yeni dəvət üçün işəgötürənlə əlaqə saxlayın.');
  }

  run("UPDATE interview_channel_events SET status = 'done', payload = NULL, processed_at = datetime('now') WHERE id = ?", event.id);
  if (session) run('UPDATE interview_channel_sessions SET last_message_id = ?, updated_at = datetime(\'now\') WHERE interview_id = ?', event.provider_event_id, event.interview_id);
}

async function handleMessage(message, phoneNumberId) {
  const sender = String(message.from || message.from_user_id || '').trim().slice(0, 128);
  const text = messageText(message);
  if (!sender || !message.id || !text) return;

  const existing = one('SELECT * FROM interview_channel_events WHERE provider_event_id = ?', message.id);
  if (existing?.status === 'done') return;

  let session = sessionForSender(phoneNumberId, sender);
  let event = existing;
  if (!event) {
    const start = text.match(/^START\s+([A-Za-z0-9_-]{20,100})$/i);
    if (start) {
      const iv = interviews.findInterviewForChannel(start[1], 'whatsapp');
      if (iv.status === 'completed') {
        event = rememberEvent({ messageId: message.id, interviewId: iv.id, action: 'complete', payload: { recipient: sender } });
      } else {
        const byInterview = one('SELECT * FROM interview_channel_sessions WHERE interview_id = ?', iv.id);
        if (byInterview && (byInterview.recipient !== sender || byInterview.provider_id !== phoneNumberId)) {
          event = rememberEvent({ messageId: message.id, interviewId: iv.id, action: 'wrong_recipient', payload: { recipient: sender } });
        } else if (!byInterview && session && session.interview_id !== iv.id) {
          event = rememberEvent({ messageId: message.id, interviewId: iv.id, action: 'busy', payload: { recipient: sender } });
        } else if (byInterview?.state === 'stopped') {
          event = rememberEvent({ messageId: message.id, interviewId: iv.id, action: 'stopped', payload: { recipient: sender } });
        } else {
          if (!byInterview) {
            run(
              "INSERT INTO interview_channel_sessions (id, company_id, interview_id, channel, recipient, provider_id, state) VALUES (?,?,?,'whatsapp',?,?,'awaiting_consent')",
              id('chs'), iv.company_id, iv.id, sender, phoneNumberId,
            );
          }
          event = rememberEvent({ messageId: message.id, interviewId: iv.id, action: 'start', payload: { recipient: sender } });
        }
      }
    } else {
      if (!session) return;
      const normalized = text.toLowerCase();
      let action = 'consent_prompt';
      let questionId = null;
      let payload = { recipient: sender, text };
      if (stop.test(normalized)) {
        action = 'stop';
      } else if (session.state === 'awaiting_consent') {
        action = yes.test(normalized) ? 'consent_yes' : no.test(normalized) ? 'consent_no' : 'consent_prompt';
      } else {
        const iv = interviews.channelInterviewById(session.interview_id, 'whatsapp');
        const question = nextQuestion(iv, json(iv.answers, []));
        action = question ? 'answer' : 'complete';
        questionId = question?.id || null;
      }
      event = rememberEvent({ messageId: message.id, interviewId: session.interview_id, action, questionId, payload });
    }
  }

  if (event.status === 'done') return;
  await processEvent(event);
}

export async function receiveWebhook(payload) {
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  for (const entry of entries) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const phoneNumberId = String(value.metadata?.phone_number_id || '');
      if (config.whatsapp.phoneNumberId && phoneNumberId !== config.whatsapp.phoneNumberId) continue;
      for (const message of value.messages || []) await handleMessage(message, phoneNumberId);
    }
  }
}
