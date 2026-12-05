// P2/P3 modulları üçün ümumi köməkçilər: namizəd/işçi linkləri, son tarixlər, giriş yoxlamaları.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { AIError } from '../ai/service.js';

export const newToken = () => crypto.randomBytes(24).toString('base64url');
export const shortId = () => crypto.randomUUID().slice(0, 8);
export const inDays = (d, min = 1, max = 30) => new Date(Date.now() + Math.max(min, Math.min(max, Number(d) || 7)) * 86400000).toISOString();
// SQLite datetime('now') UTC-dir, amma "Z" olmadan saxlanılır
export const toDate = (s) => (s ? new Date(String(s).includes('T') ? s : String(s).replace(' ', 'T') + 'Z') : null);
export const isPast = (s) => !!s && toDate(s) < new Date();
export const publicLink = (prefix, token) => `${config.publicUrl}${config.basePath}/${prefix}/${token}`;
export const LANG = { az: 'Azərbaycan', en: 'ingilis', ru: 'rus' };
export const langOf = (l) => (LANG[l] ? l : 'az');

export function fail(message, status = 400, code) {
  return new AIError(message, { status, ...(code ? { code } : {}) });
}
export function must(row, message = 'Tapılmadı') {
  if (!row) throw fail(message, 404);
  return row;
}
export const clampStr = (v, n = 2000) => String(v ?? '').trim().slice(0, n);
export const numOrNull = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
export const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);
