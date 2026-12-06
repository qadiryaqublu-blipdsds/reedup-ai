// Softon.dev Job Data API — lisenziyalı ehtiyat mənbə (82 Azərbaycan mənbəyi, gündə 3 dəfə yenilənir).
// Açar yalnız serverdə: .env → SOFTON_API_KEY. Pulsuz plan: ayda 100 sorğu → gündə ən çox SOFTON_MAX_REQUESTS_PER_RUN (3).
// İstifadə şərtləri (https://softon.dev/docs/shared/use): məhsulda göstərmək olar; bazanı toptan başqasına ötürmək olmaz;
// hər elanda mənbə linki (url) saxlanmalıdır; abunəlik bitərsə 30 gün ərzində elanlar çıxarılmalıdır; 410 = silinməlidir.
// Əlaqə sahələri (contact_email, contact_phone) qəsdən oxunmur.
import { config } from '../../config.js';
import { ConfigMissingError } from '../http.js';

const DAY = 24 * 3600 * 1000;

export default {
  id: 'softon',
  name: 'Softon.dev API',
  homepage: 'https://softon.dev/',
  respectRobots: false, // açarla istifadə olunan rəsmi API — robots.txt veb səhifələr üçündür
  closesByMissing: false, // yalnız yeni elanlar gəlir; bağlanma deadline_at və active sahəsi ilə
  tos: { allowed: true, checkedAt: '2026-12-06', url: 'https://softon.dev/docs/shared/use', note: 'Rəsmi API, açar ilə' },
  maxRequests: () => config.crawler.softon.maxRequestsPerRun,
  headers: () => (config.crawler.softon.key ? { authorization: `Bearer ${config.crawler.softon.key}` } : {}),

  async list({ fetcher, state }) {
    const { key, baseUrl, maxRequestsPerRun } = config.crawler.softon;
    if (!key) throw new ConfigMissingError('SOFTON_API_KEY təyin edilməyib — Softon mənbəyi ötürüldü');
    const st = (state.softon ||= {});
    // Su nişanı (watermark): yalnız bundan sonra Softon-a İLK DƏFƏ düşən elanlar. Siyahı tam keçiləndə irəli çəkilir.
    const watermark = st.cursorWatermark || st.watermark || new Date(Date.now() - 3 * DAY).toISOString();
    let next = st.cursor || null;
    let newest = st.pendingNewest || watermark;
    const items = [];
    let done = false;
    while (fetcher.requests < maxRequestsPerRun) {
      const url = next && /^https?:/.test(next)
        ? next
        : `${baseUrl}/jobs?limit=100&first_seen_after=${encodeURIComponent(watermark)}${next ? `&cursor=${encodeURIComponent(next)}` : ''}`;
      const { data } = await fetcher.json(url);
      for (const row of data?.data || []) {
        items.push({ externalId: row.id, url: row.url || row.source_url, raw: row });
        if (row.first_seen_at && row.first_seen_at > newest) newest = row.first_seen_at;
      }
      next = data?.meta?.next || null;
      if (!next) { done = true; break; }
    }
    if (done) {
      st.watermark = newest;
      delete st.cursor; delete st.cursorWatermark; delete st.pendingNewest;
    } else {
      st.cursor = next; st.cursorWatermark = watermark; st.pendingNewest = newest; // növbəti gecə buradan davam
    }
    return { items, complete: false };
  },

  normalize(row) {
    if (row.country && !/^(az|aze|azerbaijan|azərbaycan)/i.test(String(row.country))) return { skip: `country_${row.country}` };
    const desc = [row.description, row.requirements].filter(Boolean).join('\n\n');
    return {
      title: row.title,
      company: row.company?.name || row.company,
      city: row.city || row.location,
      descriptionHtml: desc,
      salaryMin: row.salary_from,
      salaryMax: row.salary_to,
      salaryCurrency: row.salary_currency,
      employmentType: row.employment_type,
      remote: row.remote,
      postedAt: row.posted_at,
      validThrough: row.deadline_at,
      originName: row.source_name || row.source,
      originUrl: row.source_url || null,
      active: row.active !== false,
    };
  },
};
