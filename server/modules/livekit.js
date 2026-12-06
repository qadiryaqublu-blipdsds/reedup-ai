import { AccessToken, WebhookReceiver } from 'livekit-server-sdk';
import { config } from '../config.js';
import { AIError } from '../ai/service.js';

export function liveKitAvailable() {
  if (!config.livekit.url || !config.livekit.apiKey || !config.livekit.apiSecret) return false;
  try {
    const url = new URL(config.livekit.url);
    return Boolean(url.host && (url.protocol === 'wss:' || (config.env !== 'production' && url.protocol === 'ws:')));
  } catch { return false; }
}

function liveKitUrl() {
  if (!liveKitAvailable()) {
    throw new AIError('LiveKit inteqrasiyası konfiqurasiya edilməyib', { status: 503, code: 'livekit_not_configured' });
  }
  let url;
  try { url = new URL(config.livekit.url); } catch { throw new AIError('LIVEKIT_URL yanlışdır', { status: 503, code: 'livekit_config_invalid' }); }
  if (!['wss:', ...(config.env === 'production' ? [] : ['ws:'])].includes(url.protocol) || !url.host) {
    throw new AIError('LIVEKIT_URL təhlükəsiz WebSocket ünvanı olmalıdır', { status: 503, code: 'livekit_config_invalid' });
  }
  return url.toString().replace(/\/$/, '');
}

export async function createParticipantToken({ room, identity, name }) {
  const url = liveKitUrl();
  const access = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
    identity,
    name,
    ttl: '15m',
  });
  access.addGrant({
    roomJoin: true,
    room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });
  return { url, token: await access.toJwt() };
}

export async function verifyWebhook(rawBody, authorization) {
  if (!liveKitAvailable()) {
    throw new AIError('LiveKit inteqrasiyası konfiqurasiya edilməyib', { status: 503, code: 'livekit_not_configured' });
  }
  if (!rawBody || !authorization) {
    throw new AIError('LiveKit webhook imzası yoxdur', { status: 401, code: 'livekit_webhook_unauthorized' });
  }
  try {
    return await new WebhookReceiver(config.livekit.apiKey, config.livekit.apiSecret).receive(rawBody, authorization);
  } catch {
    throw new AIError('LiveKit webhook imzası yanlışdır', { status: 401, code: 'livekit_webhook_unauthorized' });
  }
}
