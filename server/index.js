import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, assertProductionConfig, ROOT } from './config.js';
import './db.js';
import { buildRouter, errorHandler } from './routes.js';
import { startScheduler } from './modules/automation.js';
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
      'connect-src': ["'self'"],
      'frame-ancestors': ["'self'"],
    },
  },
}));
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

const pub = path.join(ROOT, 'public');
const router = express.Router();
router.use('/api', buildRouter());
// Statik fayllar yaddaşdan verilir (cPanel/LiteSpeed lsnode fayl axınında 503 qaytarır).
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const fileCache = new Map();
function sendStatic(res, file, maxAge = 0) {
  let buf = fileCache.get(file);
  if (!buf) {
    try { buf = fs.readFileSync(file); } catch { return res.status(404).type('text/plain').send('Tapılmadı'); }
    if (config.env === 'production') fileCache.set(file, buf);
  }
  res.set('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
  res.set('Cache-Control', maxAge ? `public, max-age=${maxAge}` : 'no-cache');
  res.end(buf);
}
const assetsDir = path.join(pub, 'assets');
router.get('/assets/*', (req, res) => {
  const file = path.resolve(assetsDir, '.' + path.posix.normalize('/' + req.params[0]));
  if (!file.startsWith(assetsDir + path.sep)) return res.status(404).end();
  sendStatic(res, file, 3600);
});
router.get('/i/:token', (_req, res) => sendStatic(res, path.join(pub, 'interview.html')));
// Token səhifələri: test (/t), bilik testi (/k), referans (/r), exit interview (/e), karyera köməkçisi (/c)
router.get('/:kind(t|k|r|e|c)/:token', (_req, res) => sendStatic(res, path.join(pub, 'portal.html')));
router.get('/', (req, res) => {
  // Nisbi yollar (assets/, api/) üçün sonda "/" olmalıdır: /ai → /ai/
  if (base && !req.originalUrl.split('?')[0].endsWith('/')) return res.redirect(301, `${base}/`);
  sendStatic(res, path.join(pub, 'app.html'));
});
router.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint tapılmadı' }));
app.use(base || '/', router);
app.use(errorHandler);

app.listen(config.port, () => {
  console.log(`Reedup AI ${config.env} rejimində işləyir: http://localhost:${config.port}${base || '/'}  (AI: ${config.ai.provider})`);
  startScheduler();
  startCrawlerScheduler();
});
