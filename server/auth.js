// Autentifikasiya: JWT (httpOnly cookie) + rol əsaslı icazə + şirkət inteqrasiya API açarı.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { one } from './db.js';

const SECRET = config.jwtSecret || crypto.randomBytes(32).toString('hex'); // dev-də hər restartda yeni
const COOKIE = 'reedup_ai_session';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const hashPassword = (p) => bcrypt.hashSync(p, 11);
export const checkPassword = (p, h) => bcrypt.compareSync(p, h);
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Şifrə dəyişəndə köhnə sessiyalar etibarsız olsun deyə tokenə şifrə hash-inin qısa izi yazılır
const pwVersion = (hash) => sha256(String(hash || '')).slice(0, 12);

export function issueSession(res, user) {
  const token = jwt.sign({ sub: user.id, cid: user.company_id, role: user.role, pv: pwVersion(user.password_hash) }, SECRET, { expiresIn: '12h' });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.env === 'production',
    maxAge: 12 * 3600 * 1000,
    path: config.basePath || '/',
  });
}

export function clearSession(res) {
  res.clearCookie(COOKIE, { path: config.basePath || '/' });
}

export function requireUser(req, _res, next) {
  const token = req.cookies?.[COOKIE] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || null;
  if (!token) return next(new HttpError(401, 'Daxil olmaq tələb olunur'));
  try {
    const payload = jwt.verify(token, SECRET);
    const user = one('SELECT id, company_id, email, name, role, password_hash FROM users WHERE id = ?', payload.sub);
    if (!user || (payload.pv && payload.pv !== pwVersion(user.password_hash))) return next(new HttpError(401, 'Sessiya etibarsızdır'));
    delete user.password_hash;
    req.user = user;
    req.companyId = user.company_id;
    next();
  } catch {
    next(new HttpError(401, 'Sessiyanın müddəti bitib'));
  }
}

// owner > hr > viewer
const RANK = { viewer: 1, hr: 2, owner: 3 };
export const requireRole = (min) => (req, _res, next) => {
  if ((RANK[req.user?.role] || 0) < RANK[min]) return next(new HttpError(403, 'Bu əməliyyat üçün icazəniz yoxdur'));
  next();
};

// Mövcud Reedup backend-i üçün server-server inteqrasiyası: X-Api-Key başlığı.
export function requireApiKey(req, _res, next) {
  const key = req.headers['x-api-key'];
  if (!key || typeof key !== 'string') return next(new HttpError(401, 'X-Api-Key tələb olunur'));
  const company = one('SELECT id, name FROM companies WHERE api_key_hash = ?', sha256(key));
  if (!company) return next(new HttpError(401, 'API açarı etibarsızdır'));
  req.companyId = company.id;
  req.user = { id: null, company_id: company.id, role: 'hr', name: 'integration' };
  next();
}

export function newApiKey() {
  const key = `rdp_${crypto.randomBytes(24).toString('base64url')}`;
  return { key, hash: sha256(key), prefix: key.slice(0, 10) };
}
