import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, assertProductionConfig, ROOT } from './config.js';
import './db.js';
import { buildRouter, errorHandler } from './routes.js';
import { startScheduler } from './modules/automation.js';
import { startScheduler as startAggregatorScheduler } from './modules/job-aggregator.js';
import { startMailbox } from './modules/mailbox.js';
import { startCrawlerScheduler } from './crawler/engine.js';

assertProductionConfig();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
const base = config.basePath;
// cPanel/Passenger alt yolu (/ai) bəzən sorğudan kəsib ötürür — hər iki halda eyni marşrutlar işləsin.
if (base) app.use((req, _res, next) => {
  if (req.url !== base && !req.url.startsWith(base + '/') && !req.url.startsWith(base + '?')) req.url = base + req.url;
  next();
});
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'default-src': ["'self'"],
      'style-src': ["'self'", 'https://fonts.googleapis.com', "'unsafe-inline'"],
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'img-src': ["'self'", 'data:'],
      'media-src': ["'self'", 'blob:'],
      'script-src': ["'self'"],
      'connect-src': ["'self'", ...(config.livekit.url ? [config.livekit.url] : [])],
      'frame-ancestors': ["'self'"],
    },
  },
}));
app.use(express.json({
  limit: '2mb',
  type: ['application/json', 'application/webhook+json'],
  verify: (req, _res, buffer) => {
    if (req.originalUrl.includes('/api/webhooks/whatsapp') || req.originalUrl.includes('/api/webhooks/livekit')) req.rawBody = Buffer.from(buffer);
  },
}));
app.use(cookieParser());

const pub = path.join(ROOT, 'public');
const router = express.Router();
router.use('/api', buildRouter());
// Statik fayllar yaddaşdan verilir (cPanel/LiteSpeed lsnode fayl axınında 503 qaytarır).
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
// Keş: hər faylın ETag-i məzmunun hash-idir. Brauzer hər dəfə yoxlayır (no-cache), dəyişməyibsə 304 alır —
// yeni versiya deploy olunan kimi görünür, köhnə CSS/JS bir saat qalmır. Böyük fayllar gzip ilə verilir.
const fileCache = new Map();
function loadStatic(file) {
  let entry = fileCache.get(file);
  if (entry) return entry;
  const buf = fs.readFileSync(file);
  const type = TYPES[path.extname(file)] || 'application/octet-stream';
  const gz = buf.length > 1024 && /text|javascript|json|svg/.test(type) ? zlib.gzipSync(buf, { level: 9 }) : null;
  entry = { buf, gz, type, etag: `"${crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 20)}"` };
  if (config.env === 'production') fileCache.set(file, entry);
  return entry;
}
function sendStatic(req, res, file) {
  let e;
  try { e = loadStatic(file); } catch { return res.status(404).type('text/plain').send('Tapılmadı'); }
  res.set('Content-Type', e.type);
  res.set('Cache-Control', 'no-cache');
  res.set('ETag', e.etag);
  res.set('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === e.etag) return res.status(304).end();
  if (e.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { res.set('Content-Encoding', 'gzip'); return res.end(e.gz); }
  res.end(e.buf);
}
const assetsDir = path.join(pub, 'assets');
router.get('/assets/livekit-client.js', (req, res) => sendStatic(req, res, path.join(ROOT, 'node_modules', 'livekit-client', 'dist', 'livekit-client.umd.js')));
router.get('/assets/*', (req, res) => {
  const file = path.resolve(assetsDir, '.' + path.posix.normalize('/' + req.params[0]));
  if (!file.startsWith(assetsDir + path.sep)) return res.status(404).end();
  sendStatic(req, res, file);
});
router.get('/i/:token', (req, res) => sendStatic(req, res, path.join(pub, 'interview.html')));
// Token səhifələri: test (/t), bilik testi (/k), referans (/r), exit interview (/e), karyera köməkçisi (/c), məzuniyyət (/m)
router.get('/:kind(t|k|r|e|c|m)/:token', (req, res) => sendStatic(req, res, path.join(pub, 'portal.html')));
// Açıq tanıtım səhifəsi (giriş tələb etmir)
router.get('/welcome', (req, res) => sendStatic(req, res, path.join(pub, 'landing.html')));
router.get('/', (req, res) => {
  // Nisbi yollar (assets/, api/) üçün sonda "/" olmalıdır: /ai → /ai/
  if (base && !req.originalUrl.split('?')[0].endsWith('/')) return res.redirect(301, `${base}/`);
  sendStatic(req, res, path.join(pub, 'app.html'));
});
router.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint tapılmadı' }));
app.use(base || '/', router);
app.use(errorHandler);

app.listen(config.port, () => {
  console.log(`Reedup AI ${config.env} rejimində işləyir: http://localhost:${config.port}${base || '/'}  (AI: ${config.ai.provider})`);
  startScheduler();
  startAggregatorScheduler();
  startMailbox();
  startCrawlerScheduler();
});
