import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, assertProductionConfig, ROOT } from './config.js';
import './db.js';
import { buildRouter, errorHandler } from './routes.js';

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
router.use('/assets', express.static(path.join(pub, 'assets'), { maxAge: '1h' }));
router.get('/i/:token', (_req, res) => res.sendFile(path.join(pub, 'interview.html')));
router.get('/', (req, res) => {
  // Nisbi yollar (assets/, api/) üçün sonda "/" olmalıdır: /ai → /ai/
  if (base && !req.originalUrl.split('?')[0].endsWith('/')) return res.redirect(301, `${base}/`);
  res.sendFile(path.join(pub, 'app.html'));
});
router.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint tapılmadı' }));
app.use(base || '/', router);
app.use(errorHandler);

app.listen(config.port, () => {
  console.log(`Reedup AI ${config.env} rejimində işləyir: http://localhost:${config.port}${base || '/'}  (AI: ${config.ai.provider})`);
});
