// vakansiya.az — robots.txt: Allow /, Content-Signal: search=yes, ai-train=no (elanlar AI-a verilmir — avtomatik aşkarlanır).
// Joomla JSJobs saytı: sitemap və JSON-LD yoxdur; siyahı ana səhifədən, sahələr HTML-dən. "Əlaqə məlumatı" bölməsi oxunmur.
// ŞƏRTLƏR (2026-12-06 oxunub): https://vakansiya.az/az/yerl-dirm-qaydalar — yalnız elan yerləşdirmə qaydalarıdır,
// avtomatik toplamaya qadağa yoxdur.
import { links, pick, pickHtml, parseDate } from '../parsers.js';

export default {
  id: 'vakansiya',
  name: 'Vakansiya.az',
  homepage: 'https://vakansiya.az/az/',
  refreshDays: 3,
  aiAllowed: false,
  tos: { allowed: true, checkedAt: '2026-12-06', url: 'https://vakansiya.az/az/yerl-dirm-qaydalar', note: 'Qaydalarda qadağa yoxdur; ai-train=no' },

  async list({ fetcher }) {
    const r = await fetcher.get('https://vakansiya.az/az/');
    if (r.status !== 200) throw new Error(`Siyahı açılmadı (HTTP ${r.status})`);
    const items = [];
    for (const [href, m] of links(r.text, /href="(\/az\/job\/[^"]*?-(\d+))"/g, 'https://vakansiya.az/')) {
      items.push({ externalId: m[2], url: href, lastmod: null });
    }
    if (!items.length) throw new Error('Siyahıda elan linki tapılmadı (saytın quruluşu dəyişib?)');
    return { items, complete: true };
  },

  async detail({ fetcher }, item) {
    const r = await fetcher.get(item.url);
    if (r.status === 404 || r.status === 410) return { gone: true };
    if (r.status !== 200) throw new Error(`Elan səhifəsi açılmadı (HTTP ${r.status})`);
    return { html: r.text };
  },

  normalize({ html }) {
    const title = pick(html, /class="jsjobs-main-page-title">([\s\S]*?)<\/span>/);
    if (!title) return { skip: 'no_title' };
    const sal = html.match(/Əmək haqqı:<\/span>\s*<span class="js_job_data_value">\s*(\d[\d\s]*)(?:-\s*(\d[\d\s]*))?\s*(azn|usd|eur)?/i);
    const n = (s) => (s ? Number(String(s).replace(/\s/g, '')) : null);
    return {
      title,
      company: pick(html, /class="jsjobs-company-name">([\s\S]*?)<\/span>\s*<\/span>/) || pick(html, /class="js_job_company_anchor"[^>]*>([\s\S]*?)<\/a>/),
      city: pick(html, /class="jsjobs-location-wrap">([\s\S]*?)<\/span>/),
      // Yalnız "Təsviri" və "Tələblər" — "Əlaqə məlumatı" (jsjobs-overview) daxil deyil
      descriptionHtml: pickHtml(html, /<div class="jsjobs-jobmore-info">([\s\S]*?)<div id="jsjobs-overview">/) || '',
      postedAt: parseDate(pick(html, /Əlavə edilib:<\/span>\s*<span class="js_job_data_value">([^<]*)/)),
      validThrough: parseDate(pick(html, /Bitmə tarixi:<\/span>\s*<span class="js_job_data_value">([^<]*)/))?.replace('T00:00:00', 'T23:59:59') || null,
      salaryMin: sal ? n(sal[1]) : null,
      salaryMax: sal ? n(sal[2]) : null,
      salaryCurrency: sal ? (sal[3] || 'AZN').toUpperCase() : null,
    };
  },
};
