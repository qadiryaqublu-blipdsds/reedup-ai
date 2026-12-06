// Hazır şablon: sitemap.xml-dən elan linkləri (list) → elan səhifəsi (detail) → schema.org JobPosting (normalize).
// Bu şablonla yeni sayt əlavə etmək üçün yalnız konfiqurasiya yazmaq kifayətdir (bax: boss.js).
import { parseSitemap, extractJsonLd, fromJobPosting } from '../parsers.js';

/**
 * @param {object} o
 * @param {string} o.id            unikal ad (məs. 'boss')
 * @param {string} o.name          göstəriləcək ad
 * @param {string} o.homepage      saytın ana səhifəsi
 * @param {string[]} o.sitemaps    vakansiya linkləri olan sitemap(lar) və ya sitemap index
 * @param {RegExp} o.urlPattern    vakansiya linki; 1-ci qrup = elanın mənbədəki ID-si
 * @param {object} o.tos           { allowed, checkedAt, url, note } — şərtlər yoxlanışının nəticəsi
 * @param {string} [o.country]     yalnız bu ölkə (JobPosting addressCountry), məs. 'AZ'
 * @param {number} [o.minDelayMs]  sayta sorğular arası minimum fasilə
 */
export function sitemapJsonLdConnector(o) {
  return {
    id: o.id,
    name: o.name,
    homepage: o.homepage,
    tos: o.tos,
    aiAllowed: o.aiAllowed,
    minDelayMs: o.minDelayMs,

    async list({ fetcher }) {
      const seen = new Map();
      const queue = [...o.sitemaps];
      let complete = true;
      let guard = 0;
      while (queue.length && guard++ < 50) {
        const url = queue.shift();
        const r = await fetcher.get(url, { accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5' });
        if (r.status !== 200) { complete = false; continue; }
        const sm = parseSitemap(r.text);
        queue.push(...sm.index.filter((u) => !o.indexFilter || o.indexFilter.test(u)));
        for (const u of sm.urls) {
          const m = u.url.match(o.urlPattern);
          if (m && !seen.has(m[1])) seen.set(m[1], { externalId: m[1], url: u.url, lastmod: u.lastmod });
        }
      }
      if (!seen.size) throw new Error('Sitemap-də heç bir vakansiya linki tapılmadı (saytın quruluşu dəyişib?)');
      return { items: [...seen.values()], complete };
    },

    async detail({ fetcher }, item, { conditional }) {
      const r = await fetcher.get(item.url, { conditional });
      if (r.notModified) return { notModified: true };
      if (r.status === 404 || r.status === 410) return { gone: true };
      if (r.status !== 200) throw new Error(`Elan səhifəsi açılmadı (HTTP ${r.status}): ${item.url}`);
      return { html: r.text };
    },

    normalize(raw) {
      const jp = extractJsonLd(raw.html, 'JobPosting')[0];
      if (!jp) return { skip: 'no_jobposting' };
      const f = fromJobPosting(jp);
      if (o.country && f.country && f.country !== o.country && !f.country.startsWith(o.country)) return { skip: `country_${f.country}` };
      return o.mapPosting ? o.mapPosting(f, jp) : f;
    },
  };
}
