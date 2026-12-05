# Reedup AI — Recruitment & HR Automation (P1)

Reedup üçün ayrıca, modul şəklində qurulmuş AI xidməti. Mövcud saytın yanında eyni domendə (`https://reedup.az/ai/`) işləyir, mövcud kodu dəyişmir və Reedup ATS-i ilə API vasitəsilə inteqrasiya olunur. Dizayn Inter tipoqrafiyasına, jade/teal və slate rəng palitrasına, kartlara, faiz halqalarına və bar qrafiklərinə əsaslanır.

## P1 modulları (hamısı işlək, real backend ilə)

| Modul | Harada | Nə edir |
|---|---|---|
| **AI CV Scoring & Analysis** | CV analizi | PDF/DOC/DOCX/TXT oxuma, profilin strukturlaşdırılması, dublikat aşkarlama (eyni fayl / eyni e-poçt-telefon), 6 meyar üzrə 100 ballıq çəkili bal, hər meyar üçün sübut, güclü/zəif tərəflər, çatışmayan bacarıqlar, sıralama, yüklənən hesabat |
| **AI Candidate Matching** | Uyğunlaşdırma | Bütün namizəd bazası üzrə axtarış (razılıq nəzərə alınır), bacarıq indeksi + AI yenidən sıralama, güclü/potensial/zəif qrupları, alternativ vakansiyalar |
| **AI Job Description Generator** | Vakansiyalar | Vəzifə adından AZ/EN/RU mətn, öhdəliklər, tələblər, kompetensiyalar, şablonlar, ayrı-seçkilik ifadələrinin aşkarlanması (AI + lokal qaydalar), əməkhaqqı yalnız daxili məlumatdan (məlumat yoxdursa rəqəm verilmir) |
| **AI Interview Question Generator** | AI müsahibə | 10 istiqamət üzrə suallar, HR redaktə/silmə/əlavə |
| **AI Text Interview** | `/ai/i/<token>` | Namizədə link, razılıq, avtomatik yadda saxlama, təqdimat, müraciət "Müsahibə" mərhələsinə keçir |
| **AI Interview Report** | AI müsahibə | 5 kompetensiya, hansı suala əsaslandığı, cavab qeydləri, növbəti suallar, tövsiyə (yekun qərar deyil) |
| **AI HR Assistant** | HR Assistant | ATS məlumatları üzərində alətlərlə işləyən agent; status dəyişmək, dəvət, məktub, tapşırıq — yalnız HR təsdiqi ilə |
| **AI Recruitment Analytics** | Analitika | Time to Hire/Fill, Cost per Hire, konversiyalar, offer acceptance, mənbə, departament, recruiter, vakansiya performansı, mərhələ itkisi, risk siqnalları, 6 filtr, AI şərhi |

Ümumi: vahid **AI Service Layer** (Claude / Gemini / OpenAI — `.env`-də dəyişdirilir), retry, sxem yoxlaması, hər çağırışın loqu, token və USD xərci, **kredit sistemi** və aylıq limit, rollar (owner / hr / viewer), tenant izolyasiyası, audit jurnalı, razılıq və namizədin tam silinməsi, API açarları yalnız serverdə.

## VPS-ə quraşdırma (Docker ilə, tövsiyə olunur)

```bash
# 1) Kodu serverə çəkin
cd /opt && sudo git clone https://github.com/<github-istifadəçi>/reedup-ai.git && cd reedup-ai

# 2) Konfiqurasiya
sudo cp .env.example .env
sudo nano .env        # JWT_SECRET (openssl rand -hex 32), ANTHROPIC_API_KEY, PUBLIC_URL, BASE_PATH=/ai

# 3) İşə salın
sudo docker compose up -d --build
curl http://127.0.0.1:8080/ai/api/health

# 4) Nginx: deploy/nginx-reedup-ai.conf faylındakı "location /ai/" blokunu
#    mövcud saytın server { } blokuna əlavə edin
sudo nginx -t && sudo systemctl reload nginx
```

Açın: `https://<domen>/ai/` → **Şirkət qeydiyyatı** → işə başlayın.

Docker yoxdursa (Node.js 22.13+ lazımdır):

```bash
cd /opt/reedup-ai && npm ci --omit=dev && cp .env.example .env && nano .env
sudo cp deploy/reedup-ai.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now reedup-ai
```

Yeniləmə: `git pull && sudo docker compose up -d --build`. Məlumatlar `reedup-ai-data` Docker volume-da (SQLite) saxlanılır — ehtiyat nüsxə üçün bu volume-u kopyalayın.

## AI provayderini dəyişmək

`.env`-də:

```
AI_PROVIDER=claude      # və ya gemini, openai
ANTHROPIC_API_KEY=...   # seçilən provayderin açarı
```

Sonra `docker compose up -d`. Modullar dəyişmir. Hər provayder üçün iki model var: `*_MODEL_SMART` (təhlil, bal, hesabat) və `*_MODEL_FAST` (CV strukturlaşdırma, məktub mətni — daha ucuz). Defolt Claude: `claude-opus-5-5` və `claude-haiku-5-5`. Claude üçün server tərəfli fallback (`CLAUDE_FALLBACKS=default`) aktivdir — model təhlükəsizlik səbəbindən imtina edərsə sorğu avtomatik başqa modelə yönləndirilir.

## Mövcud Reedup ATS ilə inteqrasiya

**Parametrlər → API açarı yarat** ilə açar alın və mövcud Reedup backend-inin `.env` faylında saxlayın (frontend-də yox).

```bash
# Vakansiyanı sinxronlaşdır (external_id = Reedup-dakı vakansiya ID-si)
curl -X PUT https://reedup.az/ai/api/v1/vacancies/VAC123 \
  -H "X-Api-Key: $REEDUP_AI_KEY" -H "content-type: application/json" \
  -d '{"title":"Baş mühasib","department":"Maliyyə","skills":["1C","Excel"],"min_experience_years":3}'

# Müraciəti CV faylı ilə göndər → avtomatik təhlil və bal
curl -X POST https://reedup.az/ai/api/v1/applications -H "X-Api-Key: $REEDUP_AI_KEY" \
  -F vacancy_external_id=VAC123 -F candidate_external_id=USER456 -F source=reedup \
  -F consent_processing=true -F consent_matching=false -F cv=@cv.pdf

# Vakansiya üzrə sıralama
curl https://reedup.az/ai/api/v1/vacancies/VAC123/ranking -H "X-Api-Key: $REEDUP_AI_KEY"

# Mərhələ dəyişikliyi (Reedup ATS-də status dəyişəndə)
curl -X POST https://reedup.az/ai/api/v1/applications/<application_id>/stage \
  -H "X-Api-Key: $REEDUP_AI_KEY" -H "content-type: application/json" -d '{"stage":"hired"}'
```

### Vakansiya aqreqatoru

Şirkət sahibi **İşə qəbul → Vakansiya mənbələri** bölməsində yalnız rəsmi RSS/Atom və ya JSON API axınlarını əlavə edə bilər. Mənbə seçimi tanınmış domenlərlə məhdudlaşdırılıb; feed URL-si HTTPS və həmin domen üzərində olmalıdır. API sirrləri bazada saxlanmır: paneldə yalnız `.env`-də təyin edilən env dəyişəninin adı yazılır. Kollektor CAPTCHA, login, anti-bot və HTML vakansiya səhifələrini keçməyə çalışmır.

Mənbə aktivləşdirilərkən sahibi istifadə şərtləri linkini, icazə əsasını və qeydini təsdiqləyir. `robots.txt` icazəsi yenidən dərc hüququnu əvəz etmir. İdxal olunan elanlar əvvəlcə moderasiya növbəsinə düşür; təsdiqlənmiş, son 30 gündə yenilənmiş elanlar inteqrasiya API-sində görünür. Mənbə dayandırıldıqda onun elanları lentdən çıxır.

Əsas Reedup saytının serveri mərkəzi lent üçün ayrılmış Reedup inteqrasiya şirkətinin API açarı ilə aşağıdakı endpoint-i çağırmalıdır (açarı brauzerə yerləşdirməyin). Mənbələr tenant-scoped olduğuna görə adi müştəri şirkətinin açarı başqa şirkətlərin elanlarını qaytarmır:

```bash
curl 'https://reedup.az/ai/api/v1/jobs?q=analitik&location=Bakı&page=1&limit=20' \
  -H "X-Api-Key: $REEDUP_AI_KEY"
```

Cavab `items`, `total`, `page`, `limit` və `pages` sahələrini ehtiva edir. Hər elanda `id`, `title`, `employer`, `location`, `employment_type`, `description`, maaş sahələri, `published_at`, `updated_at`, `source_url` və `source_name` olur. `source_url` iş axtaranı ilkin elana yönləndirmək üçün istifadə olunmalıdır. Endpoint şirkətin API açarına bağlıdır və başqa şirkətin elanlarını qaytarmır.

İşəgötürənlər və təsdiqlənmiş partnyorlar vakansiyanı serverdən-serverə `POST /api/v1/jobs` ilə göndərə bilər. Elan `pending` moderasiyaya düşür; yalnız HR sahibi hüquq sənədini yoxlayıb təsdiqlədikdən sonra lentdə görünür. `external_id` təkrar göndərişləri idempotent edir; eyni ID ilə məzmun yenilənsə, elan yenidən moderasiyaya qayıdır.

```bash
curl -X POST 'https://reedup.az/ai/api/v1/jobs' \
  -H "X-Api-Key: $REEDUP_AI_KEY" -H "content-type: application/json" \
  -d '{
    "external_id":"partner-job-123",
    "title":"Data analitik",
    "employer":"Nümunə MMC",
    "location":"Bakı",
    "employment_type":"full-time",
    "description":"SQL və hesabat təcrübəsi",
    "source_name":"Nümunə MMC",
    "source_url":"https://employer.example/jobs/data-analyst",
    "terms_url":"https://employer.example/terms",
    "rights_confirmed":true,
    "rights_note":"Elanı dərc edən işəgötürən tərəfindən Reedup-da paylaşmağa icazə verilib."
  }'
```

`rights_confirmed` göndərənin hüquq bəyanatıdır, avtomatik hüquqi yoxlama deyil. HR sahibi təsdiq etməzdən əvvəl `terms_url` və icazə əsasını yoxlamalıdır. Partnyor göndərişləri yalnız son 30 gündə yenilənəndə açıq lentdə qalır.

JSON API cavabı kök array, `jobs`, `items`, `data.jobs` və ya `data.items` formatında ola bilər. Sahə xəritəsi mənbə panelində verilir. Açar env dəyişəni `JOB_FEED_` və ya `AGGREGATOR_` prefiksi ilə adlandırılır (məsələn, `JOB_FEED_BOSS_API_TOKEN=...`) və `Authorization: Bearer` başlığında göndərilir. Feed ölçüsü 2 MB, bir icrada element sayı 500 ilə məhdudlaşır; sorğu HTTPS, timeout və `robots.txt` qaydaları ilə qorunur. LinkedIn rəsmi inteqrasiya/icazə olmadan dəstəklənmir. Əsas ictimai sayt repozitoriyası bu repoda olmadığı üçün onun UI/SEO səhifələri bu commit-in əhatəsinə daxil deyil.

Geri bildiriş üçün `.env`-də `OUTBOUND_WEBHOOK_URL` təyin edin: `cv.scored`, `interview.report_ready`, `application.stage_changed` hadisələri `X-Reedup-Signature` (HMAC-SHA256, `OUTBOUND_WEBHOOK_SECRET`) ilə göndərilir.

## E-poçt və canlı bildirişlər

- **Göndərmə (SMTP):** `SMTP_HOST`, `SMTP_PORT` (465 = TLS, 587 = STARTTLS), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. Məktublar HTML + mətn formatında gedir, hər biri `emails` cədvəlində saxlanılır. Test (DEMO, `example.com`) ünvanlarına göndərilmir.
- **Qəbul (IMAP):** `IMAP_HOST`, `IMAP_PORT=993` (istifadəçi/şifrə boşdursa SMTP-dən götürülür). Qutu hər `IMAP_INTERVAL_SEC` saniyədə yoxlanılır; namizəd cavabı yazışma zəncirinə (In-Reply-To) və ya göndərənin ünvanına görə namizədə bağlanır, çatdırılmayan məktub "uğursuz" kimi işarələnir. Əlavə npm paketi tələb etmir.
- **Canlı bildirişlər:** `GET /api/events` (Server-Sent Events). Bağlantı alınmasa panel hər 45 saniyədə sadə sorğuya keçir.

- **Şifrə bərpası:** SMTP qurulubsa giriş ekranında "Şifrəni unutmusunuz?" işləyir (link 1 saat, bir dəfəlik; şifrə dəyişəndə köhnə sessiyalar bağlanır).
- Yoxlama: Parametrlər → E-poçt → "Özümə test məktubu göndər" və "Gələnləri indi yoxla".

## WhatsApp müsahibələri

Meta WhatsApp Cloud API ilə WhatsApp formatlı müsahibə üçün aşağıdakı secret-ləri server mühitində təyin edin:

```
META_WA_ACCESS_TOKEN=...
META_WA_APP_SECRET=...
META_WA_VERIFY_TOKEN=...
META_WA_PHONE_NUMBER_ID=...
META_WA_BUSINESS_NUMBER=994501234567
META_WA_GRAPH_VERSION=v22.0
```

Meta tətbiqində webhook callback URL-ni `https://<domen>/api/webhooks/whatsapp` olaraq qurun, eyni `META_WA_VERIFY_TOKEN`-u verification token kimi verin və `messages` hadisəsinə abunə olun. Namizəd dəvət linkindən söhbəti özü başladır; sistem müsahibə razılığını alandan sonra sualları göndərir. Dəvət və cavablar yalnız serverdə işlənir, webhook imzası `META_WA_APP_SECRET` ilə yoxlanır. Namizədi əvvəlcədən sərbəst mətnlə mesajlandırmır.

## Canlı video müsahibələri (LiveKit Cloud)

LiveKit Cloud layihəsi yaradın və aşağıdakı dəyişənləri serverin mühitində (məsələn, Railway Variables) saxlayın:

```
LIVEKIT_URL=wss://<project>.livekit.cloud
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
```

LiveKit layihəsinin Webhooks bölməsində callback URL-ni `https://<domen>/api/webhooks/livekit` olaraq təyin edin; `BASE_PATH=/ai` istifadə edilirsə URL `https://<domen>/ai/api/webhooks/livekit` olur. Webhook imzası serverdə yoxlanır və hadisələrin təkrar çatdırılması deduplikasiya edilir. Server LiveKit açarları hazır deyilsə canlı görüş yaratmaq bağlanır.

Görüş vaxtı HR panelindən seçilir, namizəd razılıq verdikdən sonra iştirakını təsdiqləyir. Kamera, mikrofon və ekran paylaşımı LiveKit vasitəsilə ötürülür; görüşlər qeydə alınmır və HR qiymətləndirməsini ayrıca əlavə edir. İştirakçı tokenləri serverdə, görüş otağı və rol üçün məhdud hüquqla yaradılır və 15 dəqiqəyə bitir.

Async səs/video cavabları LiveKit-dən ayrı olaraq `DATA_DIR/media` qovluğunda qalır. Bu qovluq üçün deploy mühitində persistent disk/volume qoşun və `MEDIA_RETENTION_DAYS` ilə saxlanma müddətini müəyyən edin.

## Kreditlər

Defolt qiymətlər (`server/config.js`, 1 kredit = 0.10 AZN ilkin təklif): CV balı 1, uyğunlaşdırma 2, vakansiya mətni 2, sual dəsti 2, müsahibə hesabatı 5, assistent mesajı 1, analitika şərhi 3, məktub 1. Yeni şirkət `CREDITS_SIGNUP_BONUS` qədər kredit alır. Kredit artırmaq (ödənişdən sonra) üçün serverdə:

```bash
docker compose exec reedup-ai node -e "import('./server/ai/service.js').then(m=>console.log(m.adjustCredits('<company_id>', 500, 'payment:INV-001')))"
```

## Test

```bash
npm install
npm test        # inteqrasiya testləri; AI çağırışı əvəzinə test provayderi işləyir, xərc yoxdur
```

## Etik və hüquqi qaydalar (kodda tətbiq olunub)

- Bal və hesabatlar cins, yaş, milliyyət, şəkil və s. əsasında verilmir; CV qiymətləndirməyə ad və əlaqə məlumatı çıxarılaraq ("kor") göndərilir.
- Hər nəticədə model, prompt versiyası və meyar üzrə sübut saxlanılır; AI nəticəsi yekun qərar deyil.
- Namizəd məlumatlarının emalı və digər vakansiyalara uyğunlaşdırma üçün ayrıca razılıq; müsahibədən əvvəl namizədin razılığı.
- Namizədin bütün məlumatları (CV, bal, müsahibə, hesabat) bir düymə ilə silinir.
- Status dəyişmək, məktub göndərmək kimi əməliyyatlar HR təsdiqi olmadan icra olunmur.

## Struktur

```
server/
  ai/        providers.js (Claude/Gemini/OpenAI), service.js (retry, loq, xərc, kredit), schema.js
  modules/   cv, matching, jobs, interviews, assistant, analytics, ats, email, webhook
  routes.js  HTTP API      auth.js  JWT + rollar + API açarı      db.js  SQLite sxemi və miqrasiyalar
public/      app.html + assets/app.js (HR paneli), interview.html + assets/interview.js (namizəd), reedup.css
deploy/      nginx və systemd nümunələri
test/        inteqrasiya testləri
```

P2/P3 modulları ayrıca inteqrasiya testləri ilə yoxlanılır. Canlı görüşlər LiveKit Cloud üzərindən aparılır və qeyd edilmir; async səs/video cavabları isə serverin persistent `DATA_DIR/media` saxlanıcısında qalır.
