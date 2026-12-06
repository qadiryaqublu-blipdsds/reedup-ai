// position.az — robots.txt: "Disallow:" boş (hər şey icazəlidir). Sitemap və JSON-LD yoxdur:
// siyahı ana səhifədən və dövlət vakansiyaları səhifəsindən, sahələr səhifənin HTML-indən oxunur.
// ŞƏRTLƏR (2026-12-06 oxunub): yalnız məxfilik siyasəti var (https://position.az/az/privacy-policy) — toplamaya qadağa yoxdur.
import { links, pick, pickHtml } from '../parsers.js';

const LISTS = ['https://position.az/az', 'https://position.az/az/government-vacancies'];
const LANGS = ['az', 'ru', 'en'];

export default {
  id: 'position',
  name: 'Position.az',
  homepage: 'https://position.az/',
  refreshDays: 3, // lastmod yoxdur: aktiv elan 3 gündə bir yenidən yoxlanılır
  tos: { allowed: true, checkedAt: '2026-12-06', url: 'https://position.az/az/privacy-policy', note: 'İstifadə şərtlərində qadağa yoxdur' },

  async list({ fetcher }) {
    const items = new Map();
    let complete = true;
    for (const url of LISTS) {
      const r = await fetcher.get(url);
      if (r.status !== 200) { complete = false; continue; }
      for (const [href, m] of links(r.text, /href="(https:\/\/position\.az\/az\/vacancy\/[a-z0-9-]*?-?(\d+))"/g, url)) {
        if (!items.has(m[2])) items.set(m[2], { externalId: m[2], url: href, lastmod: null });
      }
    }
    if (!items.size) throw new Error('Siyahıda elan linki tapılmadı (saytın quruluşu dəyişib?)');
    return { items: [...items.values()], complete };
  },

  async detail({ fetcher }, item) {
    const r = await fetcher.get(item.url);
    if (r.status === 404 || r.status === 410 || /\/404$/.test(r.finalUrl || '')) return { gone: true };
    if (r.status !== 200) throw new Error(`Elan səhifəsi açılmadı (HTTP ${r.status})`);
    return { html: r.text };
  },

  normalize({ html }) {
    const lang = LANGS.find((l) => pick(html, new RegExp(`<span class="vacancy-title vacancy-lang-element vacancy-${l}"[^>]*>([\\s\\S]*?)</span>`)));
    if (!lang) return { skip: 'no_title' };
    const title = pick(html, new RegExp(`<span class="vacancy-title vacancy-lang-element vacancy-${lang}"[^>]*>([\\s\\S]*?)</span>`));
    let desc = pickHtml(html, new RegExp(`<div class="vacancy-text col-12 vacancy-lang-element vacancy-${lang}"[^>]*>([\\s\\S]*?)<div class="vacancy-text col-12`))
      || pickHtml(html, new RegExp(`<div class="vacancy-text col-12 vacancy-lang-element vacancy-${lang}"[^>]*>([\\s\\S]*?)<div class="follow-block`)) || '';
    desc = desc.split(/<h4>\s*Oxşar vakansiyalar/i)[0];
    const dates = html.match(/Müddət:\s*(\d{4}-\d{2}-\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})/);
    return {
      title,
      company: pick(html, /class="vacancy-company-header-title">([\s\S]*?)<\/span>/),
      city: pick(html, /<b>Şəhər:<\/b>\s*<p>\s*<span>([\s\S]*?)<\/span>/),
      descriptionHtml: desc,
      postedAt: dates ? `${dates[1]}T00:00:00+04:00` : null,
      validThrough: dates ? `${dates[2]}T23:59:59+04:00` : null,
    };
  },
};
