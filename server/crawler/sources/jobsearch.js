// jobsearch.az — robots.txt: Allow /. Sayt Nuxt (SPA) ilə qurulub: elan mətni brauzerdə ayrıca yüklənir.
// Sənədləşdirilməmiş daxili API-dən İSTİFADƏ EDİLMİR — yalnız ictimai HTML: siyahı səhifələri (?page=N) və
// elan səhifəsinin meta teqləri (vəzifə, şirkət, qısa təsvir). Tam mətn üçün namizəd mənbə linkinə keçir.
// ŞƏRTLƏR (2026-12-06 yoxlanıb): saytda istifadə şərtləri səhifəsi yoxdur; məxfilik səhifəsində qadağa yoxdur.
import { links, meta } from '../parsers.js';

const MAX_PAGES = 15; // 30 elan/səhifə → ən çox 450 son elan
const PER_PAGE = 30;

export default {
  id: 'jobsearch',
  name: 'JobSearch.az',
  homepage: 'https://jobsearch.az/',
  refreshDays: 3,
  tos: { allowed: true, checkedAt: '2026-12-06', url: 'https://jobsearch.az/static/privacy-policy', note: 'Şərtlər səhifəsi yoxdur; qadağa tapılmadı' },

  async list({ fetcher }) {
    const items = new Map();
    let complete = false;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = page === 1 ? 'https://jobsearch.az/vacancies' : `https://jobsearch.az/vacancies?page=${page}`;
      const r = await fetcher.get(url);
      if (r.status !== 200) break;
      const found = links(r.text, /href="(\/vacancies\/[a-z0-9-]*?-(\d+))"/g, 'https://jobsearch.az/');
      let added = 0;
      for (const [href, m] of found) if (!items.has(m[2])) { items.set(m[2], { externalId: m[2], url: href, lastmod: null }); added++; }
      if (found.size < PER_PAGE) { complete = true; break; } // son səhifə
      // Səhifə yeni elan vermədi (sayt ?page= parametrini nəzərə almır). Siyahı tam deyil: görünməyən elanlar bağlanmasın.
      if (added === 0) break;
    }
    if (!items.size) throw new Error('Siyahıda elan linki tapılmadı (saytın quruluşu dəyişib?)');
    return { items: [...items.values()], complete };
  },

  async detail({ fetcher }, item) {
    const r = await fetcher.get(item.url);
    if (r.status === 404 || r.status === 410) return { gone: true };
    if (r.status !== 200) throw new Error(`Elan səhifəsi açılmadı (HTTP ${r.status})`);
    return { html: r.text };
  },

  normalize({ html }) {
    // og:title = "Vəzifə - Şirkət | JobSearch.az"
    const og = (meta(html, 'og:title') || '').replace(/\s*\|\s*JobSearch\.az\s*$/i, '');
    if (!og) return { skip: 'no_title' };
    const i = og.lastIndexOf(' - ');
    return {
      title: i > 0 ? og.slice(0, i) : og,
      company: i > 0 ? og.slice(i + 3) : null,
      description: meta(html, 'description') || meta(html, 'og:description') || '',
    };
  },
};
