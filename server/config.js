// Mərkəzi konfiqurasiya. Bütün gizli açarlar yalnız serverdə (.env / mühit dəyişənləri) saxlanılır.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

// Sadə .env oxuyucu (asılılıq olmadan). Mühitdə artıq olan dəyərlər üstündür.
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv(path.join(ROOT, '.env'));

const env = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);
const num = (k, d) => Number(env(k, d));

export const config = {
  env: env('NODE_ENV', 'development'),
  port: num('PORT', 8080),
  // Saytda hansı yol altında işləyir (məs. /ai). Nginx bu yolu konteynerə ötürür.
  basePath: (env('BASE_PATH', '') || '').replace(/\/$/, ''),
  publicUrl: env('PUBLIC_URL', 'http://localhost:8080'),
  dataDir: path.resolve(ROOT, env('DATA_DIR', './data')),
  jwtSecret: env('JWT_SECRET', ''),
  allowRegistration: env('ALLOW_REGISTRATION', 'true') === 'true',
  maxUploadMb: num('MAX_UPLOAD_MB', 10),

  ai: {
    // claude | gemini | openai  (mock yalnız avtomatik testlər üçündür, production-da qadağandır)
    provider: env('AI_PROVIDER', 'claude'),
    // İki səviyyə: "smart" mürəkkəb təhlil üçün, "fast" sadə və ucuz əməliyyatlar üçün.
    models: {
      claude: { smart: env('CLAUDE_MODEL_SMART', 'claude-opus-5-5'), fast: env('CLAUDE_MODEL_FAST', 'claude-haiku-5-5') },
      // Ölçmə (2026-12): 3.8-flash ~20 san, 3.5-flash (thinking=low) ~7 san, 3.5-flash-lite (low) ~1.5 san
      gemini: { smart: env('GEMINI_MODEL_SMART', 'gemini-3.5-flash'), fast: env('GEMINI_MODEL_FAST', 'gemini-3.5-flash-lite') },
      openai: { smart: env('OPENAI_MODEL_SMART', 'gpt-4.1'), fast: env('OPENAI_MODEL_FAST', 'gpt-4.1-mini') },
      mock: { smart: 'mock-smart', fast: 'mock-fast' },
    },
    keys: {
      claude: env('ANTHROPIC_API_KEY', ''),
      gemini: env('GEMINI_API_KEY', ''),
      openai: env('OPENAI_API_KEY', ''),
    },
    // Səs → mətn: claude səs qəbul etmədiyi üçün gemini/openai istifadə olunur. Boşdursa: əsas provayder, sonra açarı olan.
    transcribeProvider: env('AI_TRANSCRIBE_PROVIDER', ''),
    openaiTranscribeModel: env('OPENAI_TRANSCRIBE_MODEL', 'gpt-4o-mini-transcribe'),
    claudeFallbacks: env('CLAUDE_FALLBACKS', 'default'), // "off" ilə söndürülür
    // Gemini "thinking" səviyyəsi (minimal | low | medium | high | off). Default "thinking" cavabı 3-5 dəfə ləngidir.
    geminiThinking: { smart: env('GEMINI_THINKING_SMART', 'low'), fast: env('GEMINI_THINKING_FAST', 'low') },
    maxRetries: num('AI_MAX_RETRIES', 1),
    timeoutMs: num('AI_TIMEOUT_MS', 60000),
    // "smart" model bu müddətdə cavab verməsə sürətli modelə keçilir
    smartTimeoutMs: num('AI_SMART_TIMEOUT_MS', 25000),
    // Toplu CV yükləməsində eyni anda emal olunan CV sayı (Gemini limitlərinə görə 3-4 optimal)
    cvConcurrency: num('CV_CONCURRENCY', 4),
    // 1M token üçün USD qiymətləri (xərc izləmə üçün). .env ilə dəyişdirilə bilər.
    pricing: {
      'claude-opus-5-5': [4, 20],
      'claude-haiku-5-5': [0.1, 0.5],
      'claude-sonnet-5-5': [2, 10],
      // Gemini qiymətləri təxminidir — ai.google.dev/pricing ilə yoxlayıb .env-də dəqiqləşdirin
      'gemini-3.8-flash': [0.5, 3],
      'gemini-3.5-flash': [0.3, 2.5],
      'gemini-3.5-flash-lite': [0.1, 0.4],
      'gpt-4.1': [2, 8],
      'gpt-4.1-mini': [0.4, 1.6],
    },
  },

  // Hər AI xidmətinin kredit qiyməti (1 kredit = 0.10 AZN ilkin təklif). Sənəddəki qiymət cədvəlinə uyğundur.
  credits: {
    signupBonus: num('CREDITS_SIGNUP_BONUS', 200),
    cost: {
      cv_score: 1,          // 100 CV = 10 AZN
      cv_parse: 0,
      matching: 2,
      jd_generate: 2,
      questions_generate: 2,
      interview_report: 5,  // 50 text interview = 25 AZN
      assistant: 1,
      analytics_insight: 3,
      email_draft: 1,
      // P2 (sənəddəki qiymətlər: 20 səsli = 40 AZN, 10 video = 50 AZN, psixometrik test 2 AZN/namizəd)
      voice_interview: 20,
      video_interview: 50,
      whatsapp_interview: 5,
      transcribe: 0,         // müsahibə paketinə daxildir
      followup: 0,           // müsahibə paketinə daxildir
      assessment: 20,
      assessment_generate: 2,
      competency_map: 3,
      salary_explain: 1,
      reference_questions: 1,
      reference_report: 3,
      // P3
      onboarding_plan: 3,
      onboarding_eval: 2,
      training_plan: 3,
      training_material: 3,
      knowledge_test: 2,
      performance_analysis: 3,
      exit_interview: 5,     // namizəd/işçi tərəfli təhlil daxil
      exit_trends: 3,
      career_portal: 10,     // namizəd üçün karyera köməkçisi linki (daxilində AI limiti credit_cap ilə)
      career_ai: 0,          // portal daxili çağırışlar link limitindən çıxılır
      risk_insight: 3,
    },
  },
  // Səsli/video cavab faylları üçün saxlama müddəti (gün) və ölçü limiti
  media: {
    retentionDays: num('MEDIA_RETENTION_DAYS', 180),
    maxUploadMb: num('MAX_MEDIA_MB', 40),
  },
  livekit: {
    url: env('LIVEKIT_URL', ''),
    apiKey: env('LIVEKIT_API_KEY', ''),
    apiSecret: env('LIVEKIT_API_SECRET', ''),
  },
  automation: {
    intervalMin: num('AUTOMATION_INTERVAL_MIN', 15),
  },
  // Vacancy Crawler. Default olaraq SÖNÜLÜDÜR: CRAWLER_ENABLED=true olmadan heç bir sayta sorğu getmir.
  crawler: {
    enabled: env('CRAWLER_ENABLED', 'false') === 'true',
    // Gündəlik işləmə saatı (Bakı vaxtı, 0-23). Gecə — hostinqə və mənbələrə ən az yük.
    hourBaku: num('CRAWLER_HOUR', 4),
    // Eyni sayta iki sorğu arasında minimum fasilə (ms). robots.txt Crawl-delay daha böyükdürsə, o götürülür.
    minDelayMs: num('CRAWLER_MIN_DELAY_MS', 2000),
    // Bir işləmədə mənbə başına maksimum detal səhifəsi (qalanları növbəti gecə).
    maxDetailsPerRun: num('CRAWLER_MAX_DETAILS', 1000),
    timeoutMs: num('CRAWLER_TIMEOUT_MS', 20000),
    // Siyahıda bu qədər gün görünməyən elan bağlanmış sayılır
    missingDays: num('CRAWLER_MISSING_DAYS', 3),
    // Ardıcıl bu qədər uğursuz işləmədən sonra mənbə dayandırılır
    maxConsecutiveErrors: num('CRAWLER_MAX_ERRORS', 3),
    // İdarəetmə API açarı (x-crawler-key başlığı). Boşdursa, idarəetmə API bağlıdır.
    adminKey: env('CRAWLER_ADMIN_KEY', ''),
    // Vergüllə: bu domenlər heç vaxt toplanmır (sayt sahibi imtina etdikdə)
    optOutDomains: env('CRAWLER_OPTOUT_DOMAINS', '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    contactUrl: env('CRAWLER_CONTACT_URL', ''),
    // Toplanan vakansiyaların düşdüyü şirkətin aqreqator moderasiya növbəsi.
    // Boşdursa və bazada yalnız bir şirkət varsa, o seçilir.
    companyId: env('CRAWLER_COMPANY_ID', ''),
    softon: {
      key: env('SOFTON_API_KEY', ''),
      baseUrl: env('SOFTON_BASE_URL', 'https://api.softon.dev/v1'),
      // Pulsuz plan ayda 100 sorğu verir: gündə 3 sorğu ≈ ayda 90.
      maxRequestsPerRun: num('SOFTON_MAX_REQUESTS_PER_RUN', 3),
    },
  },
  aggregator: {
    intervalMin: num('AGGREGATOR_INTERVAL_MIN', 15),
  },

  smtp: {
    host: env('SMTP_HOST', ''),
    port: num('SMTP_PORT', 587),
    user: env('SMTP_USER', ''),
    pass: env('SMTP_PASS', ''),
    from: env('SMTP_FROM', 'Reedup <no-reply@reedup.az>'),
    // Namizəd "Cavabla" basanda məktub bu ünvana gedir (IMAP ilə oxunan qutu). Boşdursa SMTP_USER.
    replyTo: env('SMTP_REPLY_TO', ''),
    // 465 → birbaşa TLS; 587 → STARTTLS. Self-signed sertifikatlı paylaşımlı hostinq üçün "false" edilə bilər.
    rejectUnauthorized: env('SMTP_TLS_STRICT', 'true') !== 'false',
  },
  // Gələn məktublar (namizəd cavabları). Boşdursa SMTP dəyərləri istifadə olunur; IMAP_HOST boşdursa qəbul söndürülüb.
  imap: {
    host: env('IMAP_HOST', ''),
    port: num('IMAP_PORT', 993),
    user: env('IMAP_USER', env('SMTP_USER', '')),
    pass: env('IMAP_PASS', env('SMTP_PASS', '')),
    mailbox: env('IMAP_MAILBOX', 'INBOX'),
    intervalSec: num('IMAP_INTERVAL_SEC', 120),
    secure: env('IMAP_SECURE', 'true') !== 'false',
    rejectUnauthorized: env('IMAP_TLS_STRICT', env('SMTP_TLS_STRICT', 'true')) !== 'false',
  },

  whatsapp: {
    accessToken: env('META_WA_ACCESS_TOKEN', ''),
    appSecret: env('META_WA_APP_SECRET', ''),
    verifyToken: env('META_WA_VERIFY_TOKEN', ''),
    phoneNumberId: env('META_WA_PHONE_NUMBER_ID', ''),
    businessNumber: env('META_WA_BUSINESS_NUMBER', '').replace(/\D/g, ''),
    graphVersion: env('META_WA_GRAPH_VERSION', 'v22.0'),
  },

  webhookUrl: env('OUTBOUND_WEBHOOK_URL', ''),
  webhookSecret: env('OUTBOUND_WEBHOOK_SECRET', ''),
};

export function assertProductionConfig() {
  if (config.env !== 'production') return;
  const errs = [];
  if (!config.jwtSecret || config.jwtSecret.length < 32) errs.push('JWT_SECRET ən az 32 simvol olmalıdır');
  if (config.ai.provider === 'mock') errs.push('AI_PROVIDER=mock production-da istifadə edilə bilməz');
  if (config.ai.provider !== 'mock' && !config.ai.keys[config.ai.provider]) errs.push(`${config.ai.provider} üçün API açarı təyin edilməyib`);
  if (errs.length) {
    console.error('Konfiqurasiya xətası:\n - ' + errs.join('\n - '));
    process.exit(1);
  }
}
