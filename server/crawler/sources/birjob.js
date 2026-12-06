// birjob.com — robots.txt "*" üçün Allow, amma Content-Signal: ai-train=no (elanlar AI-a verilmir).
// Sitemap /sitemap/4.xml Azərbaycan elanlarıdır (11.xml — Özbəkistan); JobPosting JSON-LD addressCountry ilə süzülür.
// ŞƏRTLƏR (2026-12-06 yoxlanıb): https://www.birjob.com/terms §4.10 — yazılı icazə olmadan avtomatlaşdırılmış toplama
// (bot, scraper, crawler, curl skripti, AI agenti) qəti qadağandır; BirJob-un özü məlumatı softon.dev vasitəsilə alır.
// Ona görə connector SÖNÜLÜ qalır; eyni elanlar Softon connector-u ilə qanuni yolla gəlir.
import { sitemapJsonLdConnector } from './_sitemap-jsonld.js';

export default sitemapJsonLdConnector({
  id: 'birjob',
  name: 'BirJob.com',
  homepage: 'https://www.birjob.com/',
  sitemaps: ['https://www.birjob.com/sitemap/4.xml'],
  urlPattern: /^https:\/\/www\.birjob\.com\/jobs\/(.+-\d+)$/,
  country: 'AZ',
  aiAllowed: false,
  tos: {
    allowed: false,
    checkedAt: '2026-12-06',
    url: 'https://www.birjob.com/terms',
    note: 'Şərtlər §4.10 yazılı icazəsiz avtomatlaşdırılmış toplamanı qadağan edir — icazə və ya Softon API lazımdır',
  },
});
