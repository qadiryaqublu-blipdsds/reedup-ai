// Mövcud Reedup backend-inə hadisə bildirişi (istəyə bağlı). HMAC-SHA256 imzası ilə.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { run } from '../db.js';

export function webhook(companyId, event, data) {
  if (!config.webhookUrl) return;
  const body = JSON.stringify({ event, company_id: companyId, data, sent_at: new Date().toISOString() });
  const sig = crypto.createHmac('sha256', config.webhookSecret || '').update(body).digest('hex');
  const send = async (attempt = 1) => {
    try {
      const r = await fetch(config.webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-reedup-signature': sig, 'x-reedup-event': event }, body, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
    } catch (e) {
      if (attempt < 3) return setTimeout(() => send(attempt + 1), 2000 * attempt);
      run('INSERT INTO audit_logs (company_id, action, entity, meta) VALUES (?,?,?,?)', companyId, 'webhook.failed', event, JSON.stringify({ error: e.message }));
    }
  };
  send();
}
