// Ümumi oxuyucular: sitemap.xml və schema.org JobPosting (JSON-LD). Əksər vakansiya saytları hər ikisini dərc edir,
// buna görə yeni connector çox vaxt yalnız konfiqurasiyadan ibarət olur.
import { decodeEntities } from './normalize.js';

// <urlset> → [{ url, lastmod }], <sitemapindex> → { index: [url, ...] }
export function parseSitemap(xml = '') {
  const text = String(xml);
  if (/<sitemapindex[\s>]/i.test(text)) {
    return { index: [...text.matchAll(/<sitemap>[\s\S]*?<loc>\s*([^<\s]+)\s*<\/loc>[\s\S]*?<\/sitemap>/gi)].map((m) => decodeEntities(m[1])), urls: [] };
  }
  const urls = [];
  for (const m of text.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
    const loc = m[1].match(/<loc>\s*([^<\s]+)\s*<\/loc>/i);
    if (!loc) continue;
    const lm = m[1].match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i);
    urls.push({ url: decodeEntities(loc[1]), lastmod: lm ? lm[1] : null });
  }
  return { index: [], urls };
}

function hasType(node, type) {
  const t = node?.['@type'];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

export function extractJsonLd(html = '', type = 'JobPosting') {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (hasType(node, type)) found.push(node);
    if (node['@graph']) walk(node['@graph']);
  };
  for (const m of String(html).matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch { /* səhv JSON — keç */ }
  }
  return found;
}

const first = (v) => (Array.isArray(v) ? v[0] : v);
const nameOf = (v) => (typeof v === 'string' ? v : v?.name || null);

// schema.org JobPosting → makePosting() üçün xam sahələr
export function fromJobPosting(jp) {
  const loc = first(jp.jobLocation);
  const addr = loc?.address && typeof loc.address === 'object' ? loc.address : {};
  const salary = jp.baseSalary || jp.estimatedSalary;
  const sv = salary?.value && typeof salary.value === 'object' ? salary.value : {};
  return {
    title: jp.title || jp.name,
    company: nameOf(first(jp.hiringOrganization)),
    city: addr.addressLocality || addr.addressRegion || (typeof loc?.address === 'string' ? loc.address : null),
    country: (addr.addressCountry?.name || addr.addressCountry || '').toString().toUpperCase() || null,
    descriptionHtml: jp.description || '',
    salaryMin: sv.minValue ?? (typeof salary?.value === 'number' ? salary.value : sv.value ?? null),
    salaryMax: sv.maxValue ?? null,
    salaryCurrency: salary?.currency || null,
    employmentType: Array.isArray(jp.employmentType) ? jp.employmentType.join(',') : jp.employmentType || null,
    remote: jp.jobLocationType === 'TELECOMMUTE',
    postedAt: jp.datePosted || null,
    validThrough: jp.validThrough || null,
    originUrl: jp.applicationContact?.url || null,
  };
}
