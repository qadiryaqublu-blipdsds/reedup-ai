# Vacancy Crawler

Azərbaycan vakansiya mənbələrindən elanları toplayır, dublikatları birləşdirir və reedup-ai bazasında saxlayır.
Bazadakı cədvəllər: `crawl_sources`, `crawl_runs`, `crawl_postings` (hər mənbədəki elan) və `crawl_jobs` (birləşdirilmiş vakansiya).

## İş axını
1. **list**: mənbədən elan linklərini alır (adətən sitemap.xml).
2. **detail**: hər elanın səhifəsini yükləyir. Yalnız yeni və dəyişmiş elanlar yüklənir (sitemap `lastmod`, ETag/Last-Modified).
3. **normalize**: elanı vahid formata salır (schema.org JobPosting). Telefon, e-poçt və WhatsApp/Telegram linkləri silinir.
4. **birləşdirmə**: eyni şirkət + şəhər + oxşar vəzifə adı + oxşar mətn bir vakansiya sayılır. Bütün mənbə linkləri saxlanılır.
5. **arxiv**: müddəti bitən və ya `CRAWLER_MISSING_DAYS` gün siyahıda görünməyən elanlar bağlanır. Vakansiyanın bütün elanları bağlananda o arxivə düşür.

## Aqreqatorla əlaqə (moderasiya və dərc)
Hər işləmədən sonra birləşdirilmiş vakansiyalar `CRAWLER_COMPANY_ID` şirkətinin **Aqreqator → Moderasiya növbəsinə** `pending` kimi düşür (`publish.js`).
- Heç nə avtomatik dərc olunmur. Sahib elanı tək-tək və ya "Avtomatik toplayıcı" panelində mənbə üzrə **"Hamısını təsdiqlə"** ilə təsdiqləyir.
- İctimai lentdə qısa çıxarış (saytlar üçün 500, Softon üçün 2000 simvol) və mənbə linki göstərilir.
- Vakansiya mənbədə bağlananda `expired` olur və lentdən çıxır. Yenidən açılanda moderasiyaya qayıdır.
- Mənbə dayandırılıbsa (şərtlər, robots.txt, opt-out), onun elanları lentə çıxmır.
- Opt-out zamanı mənbənin bütün elanları və mətnləri silinir, aqreqatorda isə `removed` olur.
- `ai_allowed = 0` olan elanlar aqreqatorda da işarələnir ("AI yox").

## Nə vaxt işləyir
- Hər gün `CRAWLER_HOUR` (Bakı vaxtı) saatından sonra bir dəfə. Server o saatda yenidən başlasa, toplama elə həmin gün sonra aparılır.
- Panelde **Aqreqator → Avtomatik toplayıcı → "İndi topla"** düyməsi ilə əl ilə (ən tez 30 dəqiqədən bir).
- Panel hər mənbənin son işləməsini göstərir: nə vaxt olub, neçə elan tapılıb, neçəsi yenidir, xəta olubsa hansı.

## Qoruyucu qaydalar (mənbə avtomatik dayandırılır)
| Hal | Vəziyyət |
|---|---|
| Connector faylında `tos.allowed: false` (saytın şərtləri qadağan edir) | `paused_tos` |
| robots.txt sayta girişi bağlayır | `paused_robots`, ~20 saat sonra yenidən yoxlanılır. Ayrı qadağan səhifələr isə sadəcə ötürülür |
| robots.txt müvəqqəti açılmır (5xx, şəbəkə) | dayandırılmır, işləmə xəta sayılır və növbəti dəfə yenidən cəhd olunur |
| HTTP 401/403/451 | `paused_blocked`, əl ilə açılana qədər |
| HTTP 429 | `paused_blocked`, `Retry-After` müddəti və ya 24 saat |
| Ardıcıl `CRAWLER_MAX_ERRORS` uğursuz işləmə | `paused_error`, ~20 saat sonra yenidən cəhd |
| `CRAWLER_OPTOUT_DOMAINS` siyahısındakı domen | `opt_out` |

Başqa qaydalar:
- Bir hosta sorğular arası ən az `CRAWLER_MIN_DELAY_MS` fasilə saxlanılır. robots.txt-dəki `Crawl-delay` daha böyükdürsə, o tətbiq olunur.
- Mənbələr bir-bir işlədilir, paralel yox.
- Bot özünü User-Agent-də `ReedupBot/1.0` kimi təqdim edir.
- robots.txt-də `Content-Signal: ai-train=no` olarsa, həmin mənbənin elanları `ai_allowed = 0` olur və AI analizinə verilməməlidir.

## Yeni sayt əlavə etmək
`sources/` qovluğunda yeni fayl yaradın. Sayt sitemap və JobPosting JSON-LD dərc edirsə, nümunə üçün `boss.js` faylına baxın:

```js
import { sitemapJsonLdConnector } from './_sitemap-jsonld.js';
export default sitemapJsonLdConnector({
  id: 'example', name: 'Example.az', homepage: 'https://example.az/',
  sitemaps: ['https://example.az/sitemap.xml'], urlPattern: /^https:\/\/example\.az\/jobs\/(\d+)$/, country: 'AZ',
  tos: { allowed: true, checkedAt: 'YYYY-MM-DD', url: 'https://example.az/terms', note: '...' },
});
```

Başqa quruluşlu saytlar üçün obyekt özü `{ id, name, homepage, tos, list(ctx), detail(ctx, item), normalize(raw) }` formatında yazılır (nümunə: `softon.js`).
**Connector-u aktiv etməzdən əvvəl saytın robots.txt faylını və istifadə şərtlərini yoxlayın.**

## Mənbələrin vəziyyəti (2026-12-06)
| Connector | Vəziyyət | Səbəb / qeyd |
|---|---|---|
| softon | aktiv (`SOFTON_API_KEY` lazımdır) | Rəsmi API. Pulsuz planda gündə 3 sorğu |
| smartjob | aktiv | Şərtlərdə qadağa yoxdur. Sitemap + JSON-LD (~680 elan) |
| position | aktiv | Yalnız məxfilik siyasəti var, qadağa yoxdur. HTML (~90 elan) |
| vakansiya | aktiv, `ai_allowed = 0` | Qaydalarda qadağa yoxdur. robots.txt-də `ai-train=no` |
| jobsearch | aktiv | Şərtlər səhifəsi yoxdur. Yalnız ictimai HTML, daxili API istifadə edilmir |
| boss | `paused_tos` | Şərtlər §8.3 avtomatik girişi qadağan edir |
| hellojob | `paused_tos` | Qaydalar bot/skript ilə toplamanı qadağan edir |
| birjob | `paused_tos` | Şərtlər §4.10. Həmçinin `ai-train=no` |

Connector yazılmayan mənbələr:
- **busy.az, jobs.glorri.az, ejob.az:** şərtlər və ya məxfilik siyasəti avtomatik toplamağı qadağan edir.
- **rabota.az, offer.az:** sayt açılmır.
- **banker.az:** xəbər saytıdır, vakansiyalar məqalə kimi dərc olunur. Gələcəkdə baxıla bilər.

## Gündəlik işləmə
- **Daimi işləyən server (Railway, VPS):** `CRAWLER_ENABLED=true` olduqda veb prosesin daxili taymeri hər gün `CRAWLER_HOUR` (Bakı vaxtı) saatında işə düşür.
- **cPanel / LiteSpeed:** hostinq 5 dəqiqə sorğu gəlməyən Node prosesini dayandırır, ona görə daxili taymerə güvənmək olmaz. Cron Jobs bölməsində gündə bir dəfə bu əmr işə salınır:
  ```
  cd ~/reedup-ai && ~/nodevenv/reedup-ai/24/bin/npm run crawl >> data/crawler.log 2>&1
  ```
- Hər iki yol eyni bazadakı kilidi istifadə edir (`crawl_meta`), ona görə gündə yalnız bir dəfə və bir prosesdə işləyir. Əl ilə yenidən işlətmək üçün: `npm run crawl -- --force`.
- Crawler-i yalnız **bir mühitdə** aktiv edin (eyni saytlara iki dəfə sorğu getməsin).

## İdarəetmə API
Bütün sorğulara `x-crawler-key: <CRAWLER_ADMIN_KEY>` başlığı əlavə olunur.
- `GET /ai/api/crawler/sources`: mənbələr və onların vəziyyəti
- `GET /ai/api/crawler/runs`: işləmə tarixçəsi
- `GET /ai/api/crawler/stats`: ümumi saylar
- `GET /ai/api/crawler/jobs?q=&city=&page=`: birləşdirilmiş vakansiyalar, mənbə linkləri ilə
- `POST /ai/api/crawler/sources/:id/run`: əl ilə işə salmaq
- `POST /ai/api/crawler/sources/:id/status {status: active|disabled|opt_out}`: şərtləri qadağan edən mənbə buradan aktiv edilə bilməz
