// Mətnin təmizlənməsi, şəxsi əlaqə məlumatlarının silinməsi və müqayisə üçün normallaşdırma.
import crypto from 'node:crypto';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ccedil: 'ç', Ccedil: 'Ç', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', bull: '•', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
export function decodeEntities(s = '') {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

export function htmlToText(html = '') {
  if (!html) return '';
  let s = String(html)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s).replace(/\r/g, '');
  return s.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter((l, i, a) => l || (a[i - 1] && a[i - 1] !== '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Şəxsi məlumat: e-poçt, telefon, WhatsApp/Telegram linkləri saxlanılmır — namizəd mənbə linkinə yönləndirilir.
// @ olan istənilən söz — səhv yazılmış ünvanlar da (məs. "ad@sayt,az")
const EMAIL = /[^\s<>()"'[\]]+@[^\s<>()"'[\]]+/g;
const PHONE = /(?:\+?\s?994|\b0)[\s\-().]*(?:\d[\s\-().]*){8,9}\d?\b|\b\d{3}[\s-]\d{3}[\s-]\d{2}[\s-]\d{2}\b|\b\d{2}[\s-]\d{3}[\s-]\d{2}[\s-]\d{2}\b/g;
const MESSENGER = /\b(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|t\.me|telegram\.me)\/\S+/gi;
export function stripContacts(text = '') {
  return String(text)
    .replace(MESSENGER, '[əlaqə mənbə saytda]')
    .replace(EMAIL, '[e-poçt mənbə saytda]')
    .replace(PHONE, '[telefon mənbə saytda]');
}

const FOLD = { ə: 'e', ı: 'i', i̇: 'i', ö: 'o', ü: 'u', ş: 's', ç: 'c', ğ: 'g', ё: 'е' };
export function normText(s = '') {
  return String(s).toLocaleLowerCase('az').normalize('NFC')
    .replace(/[əıöüşçğё]/g, (c) => FOLD[c] || c)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}#+]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

const LEGAL = /\b(mmc|asc|qsc|ojsc|cjsc|llc|ltd|limited|inc|co|company|sirketi|sirket|mehdud mesuliyyetli cemiyyeti|mehdud mesuliyyetli cemiyyet|aciq sehmdar cemiyyeti|qapali sehmdar cemiyyeti|publik huquqi sexs|phs|ooo|oao|zao|azerbaijan|azerbaycan)\b/g;
export function companyNorm(s = '') {
  return normText(s).replace(LEGAL, ' ').replace(/\s+/g, ' ').trim();
}

const CITIES = {
  baki: ['baku', 'baki', 'бакy', 'баку', 'bakida', 'baki seheri'],
  sumqayit: ['sumqayit', 'sumgait', 'sumgayit', 'сумгаит', 'сумгайыт'],
  gence: ['gence', 'ganja', 'gyandzha', 'гянджа', 'генджа'],
  mingecevir: ['mingecevir', 'mingachevir', 'мингечевир'],
  lenkeran: ['lenkeran', 'lankaran', 'ленкорань'],
  seki: ['seki', 'sheki', 'шеки'],
  naxcivan: ['naxcivan', 'nakhchivan', 'нахчыван', 'нахичевань'],
  xirdalan: ['xirdalan', 'khirdalan', 'хырдалан'],
  sirvan: ['sirvan', 'shirvan', 'ширван'],
  quba: ['quba', 'guba', 'губа'],
};
const CITY_LOOKUP = new Map(Object.entries(CITIES).flatMap(([k, vs]) => vs.map((v) => [normText(v), k])));
export function cityNorm(s = '') {
  const n = normText(s);
  if (!n) return '';
  for (const part of [n, ...n.split(' ')]) if (CITY_LOOKUP.has(part)) return CITY_LOOKUP.get(part);
  return n.split(' ')[0];
}

export function contentHash(p) {
  return crypto.createHash('sha1').update(JSON.stringify([p.title, p.company, p.city, p.description, p.salaryMin, p.salaryMax, p.validThrough])).digest('hex');
}

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || null);

// Bütün connector-ların qaytardığı vahid format
export function makePosting(p) {
  const description = clip(stripContacts(htmlToText(p.descriptionHtml ?? '') || p.description || ''), 8000);
  const out = {
    externalId: String(p.externalId),
    url: p.url,
    originUrl: p.originUrl || null,
    originName: p.originName || null,
    title: clip(stripContacts(htmlToText(p.title || '')), 300),
    company: clip(htmlToText(p.company || ''), 200),
    city: clip(htmlToText(p.city || ''), 120),
    description,
    salaryMin: num(p.salaryMin),
    salaryMax: num(p.salaryMax),
    salaryCurrency: p.salaryCurrency || null,
    employmentType: p.employmentType || null,
    remote: p.remote ? 1 : 0,
    postedAt: iso(p.postedAt),
    validThrough: iso(p.validThrough),
    active: p.active !== false,
  };
  out.hash = contentHash(out);
  return out;
}
