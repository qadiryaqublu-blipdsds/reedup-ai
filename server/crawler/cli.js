// Cron üçün: gündəlik crawler işləməsi ayrıca prosesdə.
//   npm run crawl            — bu gün işləməyibsə işlət
//   npm run crawl -- --force — bu gün işləsə də yenidən işlət
// CRAWLER_ENABLED=true olmalıdır (söndürmə açarı).
import { config } from '../config.js';
import { runDaily } from './engine.js';

if (!config.crawler.enabled) {
  console.log(`[crawler] ${new Date().toISOString()} söndürülüb (CRAWLER_ENABLED=false)`);
  process.exit(0);
}
const started = Date.now();
try {
  const r = await runDaily({ force: process.argv.includes('--force') });
  const summary = r.status === 'skipped' ? r : Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === '_published' ? v : `${v.status} +${v.created ?? 0}/~${v.updated ?? 0}/x${v.closed ?? 0}${v.note ? ' ' + v.note : ''}`]));
  console.log(`[crawler] ${new Date().toISOString()} bitdi (${Math.round((Date.now() - started) / 1000)} san)`, JSON.stringify(summary));
  process.exit(0);
} catch (e) {
  console.error(`[crawler] ${new Date().toISOString()} xəta`, e?.stack || e);
  process.exit(1);
}
