// hellojob.az — robots.txt hər şeyə icazə verir, vacancies.xml sitemap, səhifədə JobPosting JSON-LD.
// ŞƏRTLƏR (2026-12-06 yoxlanıb): https://www.hellojob.az/page/qaydalar — "Saytdakı məlumatların avtomatik vasitələrlə
// (bot, skript) toplanması" qadağan olunan davranışlar siyahısındadır. Ona görə connector SÖNÜLÜ qalır.
import { sitemapJsonLdConnector } from './_sitemap-jsonld.js';

export default sitemapJsonLdConnector({
  id: 'hellojob',
  name: 'HelloJob.az',
  homepage: 'https://www.hellojob.az/',
  sitemaps: ['https://www.hellojob.az/vacancies.xml'],
  urlPattern: /^https:\/\/www\.hellojob\.az\/vakansiya\/(.+)$/,
  country: 'AZ',
  tos: {
    allowed: false,
    checkedAt: '2026-12-06',
    url: 'https://www.hellojob.az/page/qaydalar',
    note: 'Qaydalar məlumatların bot/skript ilə toplanmasını qadağan edir — yazılı icazə lazımdır',
  },
});
