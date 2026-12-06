// smartjob.az — robots.txt: Allow /, yalnız /api/, /hesab, /login və s. bağlıdır. Sitemap index → /sitemaps/jobs/N.
// Elan səhifəsində schema.org JobPosting JSON-LD var.
// ŞƏRTLƏR (2026-12-06 oxunub): https://smartjob.az/istifade-sertleri — avtomatik toplamaya dair qadağa yoxdur.
import { sitemapJsonLdConnector } from './_sitemap-jsonld.js';

export default sitemapJsonLdConnector({
  id: 'smartjob',
  name: 'SmartJob.az',
  homepage: 'https://smartjob.az/',
  sitemaps: ['https://smartjob.az/sitemap.xml'],
  indexFilter: /\/sitemaps\/jobs\//,
  urlPattern: /^https:\/\/smartjob\.az\/vakansiyalar\/(?:[a-z0-9-]+-)?([a-z0-9]+)$/,
  country: 'AZ',
  tos: { allowed: true, checkedAt: '2026-12-06', url: 'https://smartjob.az/istifade-sertleri', note: 'Şərtlərdə avtomatik toplamaya qadağa yoxdur' },
});
