// boss.az — robots.txt /vacancies/* icazəlidir, sitemap.xml-də vakansiya linkləri var, səhifədə JobPosting JSON-LD.
// ŞƏRTLƏR (2026-12-06 yoxlanıb): https://boss.az/pages/terms-conditions §8.3 — "avtomatik proqramlarla giriş əldə etmək" qadağandır.
// Ona görə connector SÖNÜLÜ qalır. Boss.az-dan yazılı icazə alındıqda tos.allowed = true edin və icazənin tarixini qeyd edin.
import { sitemapJsonLdConnector } from './_sitemap-jsonld.js';

export default sitemapJsonLdConnector({
  id: 'boss',
  name: 'Boss.az',
  homepage: 'https://boss.az/',
  sitemaps: ['https://boss.az/sitemap.xml'],
  urlPattern: /^https:\/\/boss\.az\/vacancies\/(\d+)$/,
  country: 'AZ',
  tos: {
    allowed: false,
    checkedAt: '2026-12-06',
    url: 'https://boss.az/pages/terms-conditions',
    note: 'İstifadə şərtləri §8.3 avtomatik proqramlarla girişi qadağan edir — yazılı icazə lazımdır',
  },
});
