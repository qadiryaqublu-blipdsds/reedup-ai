// SQLite (Node daxili node:sqlite) — əlavə native asılılıq olmadan. Hər cədvəldə company_id (tenant izolyasiyası).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { publish } from './events.js';

fs.mkdirSync(config.dataDir, { recursive: true });
const dbFile = process.env.DB_FILE || path.join(config.dataDir, 'reedup-ai.db');
export const db = new DatabaseSync(dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const MIGRATIONS = [
  // 1 — əsas sxem
  `
  CREATE TABLE companies (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, api_key_hash TEXT, api_key_prefix TEXT,
    credits INTEGER NOT NULL DEFAULT 0, monthly_credit_limit INTEGER, auto_paid_usage INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE users (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','hr','viewer')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE vacancies (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    external_id TEXT, title TEXT NOT NULL, department TEXT, location TEXT, employment_type TEXT,
    description TEXT, requirements TEXT NOT NULL DEFAULT '[]', skills TEXT NOT NULL DEFAULT '[]',
    min_experience_years REAL, education TEXT, languages TEXT NOT NULL DEFAULT '[]',
    salary_min REAL, salary_max REAL, currency TEXT DEFAULT 'AZN',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft','open','paused','closed')),
    owner_user_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT,
    UNIQUE (company_id, external_id)
  );
  CREATE TABLE candidates (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    external_id TEXT, full_name TEXT, email TEXT, phone TEXT, city TEXT,
    file_name TEXT, file_hash TEXT, cv_text TEXT, profile TEXT NOT NULL DEFAULT '{}',
    skills_index TEXT NOT NULL DEFAULT '', total_experience_years REAL,
    consent_processing INTEGER NOT NULL DEFAULT 0, consent_matching INTEGER NOT NULL DEFAULT 0, consent_at TEXT,
    source TEXT, duplicate_of TEXT, parse_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT,
    UNIQUE (company_id, external_id)
  );
  CREATE INDEX idx_cand_company ON candidates(company_id);
  CREATE INDEX idx_cand_hash ON candidates(company_id, file_hash);
  CREATE INDEX idx_cand_email ON candidates(company_id, email);
  CREATE TABLE applications (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    vacancy_id TEXT NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
    candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    stage TEXT NOT NULL DEFAULT 'applied' CHECK (stage IN ('applied','screened','shortlisted','interview','offer','hired','rejected','withdrawn')),
    source TEXT, recruiter_user_id TEXT, offer_status TEXT,
    cost REAL, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT, hired_at TEXT,
    UNIQUE (vacancy_id, candidate_id)
  );
  CREATE TABLE stage_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    from_stage TEXT, to_stage TEXT NOT NULL, user_id TEXT, at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE cv_scores (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    vacancy_id TEXT NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
    score INTEGER NOT NULL, breakdown TEXT NOT NULL, strengths TEXT, gaps TEXT, missing_skills TEXT, summary TEXT, evidence TEXT,
    provider TEXT, model TEXT, prompt_version TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_scores ON cv_scores(company_id, vacancy_id, score DESC);
  CREATE TABLE question_sets (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, vacancy_id TEXT REFERENCES vacancies(id) ON DELETE SET NULL,
    title TEXT NOT NULL, language TEXT DEFAULT 'az', questions TEXT NOT NULL, created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
  );
  CREATE TABLE interviews (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    vacancy_id TEXT REFERENCES vacancies(id) ON DELETE SET NULL, application_id TEXT,
    question_set_id TEXT REFERENCES question_sets(id) ON DELETE SET NULL, questions TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE, language TEXT DEFAULT 'az', time_limit_min INTEGER,
    status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','in_progress','completed','expired','cancelled')),
    answers TEXT NOT NULL DEFAULT '[]', consent_at TEXT, started_at TEXT, completed_at TEXT, expires_at TEXT,
    created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE interview_reports (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, interview_id TEXT NOT NULL UNIQUE REFERENCES interviews(id) ON DELETE CASCADE,
    overall INTEGER, scores TEXT NOT NULL, strengths TEXT, improvements TEXT, notes TEXT, next_questions TEXT,
    evidence TEXT, recommendation TEXT, provider TEXT, model TEXT, prompt_version TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE ai_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT, user_id TEXT, service TEXT NOT NULL,
    provider TEXT, model TEXT, tier TEXT, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0,
    cost_usd REAL DEFAULT 0, credits INTEGER DEFAULT 0, status TEXT NOT NULL, error TEXT, attempts INTEGER DEFAULT 1,
    duration_ms INTEGER, ref TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_ai_logs ON ai_logs(company_id, created_at);
  CREATE TABLE credit_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, delta INTEGER NOT NULL, balance INTEGER NOT NULL,
    reason TEXT NOT NULL, ref TEXT, user_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT, user_id TEXT, action TEXT NOT NULL,
    entity TEXT, entity_id TEXT, meta TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE assistant_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, user_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
    role TEXT NOT NULL, content TEXT NOT NULL, data TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE pending_actions (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, user_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
    summary TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','failed')),
    result TEXT, decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE hr_tasks (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, title TEXT NOT NULL, due_date TEXT, related_entity TEXT, related_id TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')), created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 2 — P2: səsli/video müsahibə, psixometrik test, kompetensiya xəritəsi, əməkhaqqı, referans, avtomatlaşdırma
  `
  ALTER TABLE interviews ADD COLUMN mode TEXT NOT NULL DEFAULT 'text';
  ALTER TABLE interviews ADD COLUMN max_followups INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE interviews ADD COLUMN answer_limit_sec INTEGER;
  ALTER TABLE companies ADD COLUMN automation_paused INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE applications ADD COLUMN offer_amount REAL;
  ALTER TABLE applications ADD COLUMN offer_currency TEXT;
  CREATE TABLE interview_media (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('audio','video')), path TEXT NOT NULL, mime TEXT NOT NULL,
    size INTEGER NOT NULL, duration_sec REAL, transcript TEXT, transcript_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_media_iv ON interview_media(interview_id);
  CREATE TABLE assessment_tests (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, library_key TEXT, title TEXT NOT NULL, description TEXT,
    dimensions TEXT NOT NULL, items TEXT NOT NULL, time_limit_min INTEGER NOT NULL DEFAULT 20,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','archived')), source TEXT NOT NULL DEFAULT 'library',
    approved_by TEXT, approved_at TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE assessment_invites (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, test_id TEXT NOT NULL REFERENCES assessment_tests(id) ON DELETE CASCADE,
    candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE, vacancy_id TEXT REFERENCES vacancies(id) ON DELETE SET NULL,
    token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','in_progress','completed','expired','cancelled')),
    answers TEXT NOT NULL DEFAULT '{}', result TEXT, consent_at TEXT, started_at TEXT, deadline_at TEXT, completed_at TEXT, expires_at TEXT,
    credits_charged INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_ainv ON assessment_invites(company_id, test_id);
  CREATE TABLE competency_maps (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    vacancy_id TEXT REFERENCES vacancies(id) ON DELETE SET NULL, competencies TEXT NOT NULL, sources TEXT NOT NULL, summary TEXT,
    provider TEXT, model TEXT, prompt_version TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE salary_bands (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, title TEXT NOT NULL, level TEXT, department TEXT,
    min REAL NOT NULL, max REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'AZN', kind TEXT NOT NULL DEFAULT 'internal' CHECK (kind IN ('internal','market')),
    source_note TEXT, valid_from TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE reference_checks (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    vacancy_id TEXT REFERENCES vacancies(id) ON DELETE SET NULL, referee_name TEXT NOT NULL, referee_email TEXT, referee_phone TEXT,
    referee_relation TEXT, referee_company TEXT, questions TEXT NOT NULL DEFAULT '[]', answers TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'awaiting_consent' CHECK (status IN ('awaiting_consent','ready','sent','completed','declined','cancelled','expired')),
    consent_method TEXT, candidate_consent_at TEXT, referee_consent_at TEXT, candidate_token_hash TEXT UNIQUE, referee_token_hash TEXT UNIQUE,
    report TEXT, expires_at TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT
  );
  CREATE TABLE automation_rules (
    company_id TEXT NOT NULL, rule TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, params TEXT NOT NULL DEFAULT '{}',
    updated_by TEXT, updated_at TEXT, PRIMARY KEY (company_id, rule)
  );
  CREATE TABLE automation_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, trigger TEXT NOT NULL, summary TEXT NOT NULL,
    details TEXT, started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT
  );
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, user_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL,
    body TEXT, link TEXT, dedupe_key TEXT, read_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX idx_notif_dedupe ON notifications(company_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
  CREATE INDEX idx_notif ON notifications(company_id, read_at);
  `,
  // 3 — P3: işçilər, onboarding, təlim, performans, exit interview, karyera köməkçisi, müsahibəyə hazırlıq
  `
  CREATE TABLE employees (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    candidate_id TEXT REFERENCES candidates(id) ON DELETE SET NULL, application_id TEXT,
    full_name TEXT NOT NULL, email TEXT, position TEXT NOT NULL, department TEXT, manager_name TEXT, manager_email TEXT,
    start_date TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','left')), left_at TEXT,
    created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_emp ON employees(company_id, status);
  CREATE TABLE onboarding_plans (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, employee_id TEXT NOT NULL UNIQUE REFERENCES employees(id) ON DELETE CASCADE,
    phases TEXT NOT NULL, documents TEXT NOT NULL DEFAULT '[]', checklist TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')), evaluation TEXT,
    provider TEXT, model TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
  );
  CREATE TABLE training_materials (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, title TEXT NOT NULL, topic TEXT, level TEXT, content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'ai', created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE training_plans (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    title TEXT NOT NULL, gaps TEXT NOT NULL DEFAULT '[]', items TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')), created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
  );
  CREATE TABLE knowledge_tests (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, material_id TEXT REFERENCES training_materials(id) ON DELETE SET NULL,
    title TEXT NOT NULL, items TEXT NOT NULL, pass_score INTEGER NOT NULL DEFAULT 70, time_limit_min INTEGER NOT NULL DEFAULT 20,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','archived')), approved_by TEXT, created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE test_attempts (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, test_id TEXT NOT NULL REFERENCES knowledge_tests(id) ON DELETE CASCADE,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','in_progress','completed','expired','cancelled')),
    answers TEXT NOT NULL DEFAULT '{}', score INTEGER, passed INTEGER, details TEXT, started_at TEXT, deadline_at TEXT, completed_at TEXT,
    expires_at TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE goals (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    title TEXT NOT NULL, kpi TEXT, target REAL, actual REAL, unit TEXT, period TEXT, weight REAL NOT NULL DEFAULT 1,
    direction TEXT NOT NULL DEFAULT 'up' CHECK (direction IN ('up','down')), status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','dropped')),
    note TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
  );
  CREATE TABLE performance_reviews (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    period TEXT, kpi_summary TEXT NOT NULL, analysis TEXT NOT NULL, manager_note TEXT, provider TEXT, model TEXT,
    created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE exit_interviews (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
    department TEXT, position TEXT, tenure_months INTEGER, anonymous INTEGER NOT NULL DEFAULT 1, token_hash TEXT NOT NULL UNIQUE,
    language TEXT NOT NULL DEFAULT 'az', questions TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '[]', ratings TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','in_progress','completed','expired','cancelled')),
    analysis TEXT, reason_category TEXT, consent_at TEXT, completed_at TEXT, expires_at TEXT, created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_exit ON exit_interviews(company_id, status);
  CREATE TABLE career_links (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE, target_role TEXT, credit_cap INTEGER NOT NULL DEFAULT 30, credits_used INTEGER NOT NULL DEFAULT 0,
    consent_at TEXT, data TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
    expires_at TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE prep_sessions (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, career_link_id TEXT NOT NULL REFERENCES career_links(id) ON DELETE CASCADE,
    role TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'az', questions TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '[]', feedback TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT
  );
  `,
  // 4 — Test (demo) məlumatları: real məlumata keçərkən bir düymə ilə silinməsi üçün qeydiyyat
  `
  CREATE TABLE demo_records (
    company_id TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (company_id, entity, entity_id)
  );
  `,
  // 5 — E-poçt jurnalı (göndərilən və gələn məktublar), poçt qutusu vəziyyəti, şifrə bərpası
  `
  CREATE TABLE emails (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('out','in')),
    candidate_id TEXT REFERENCES candidates(id) ON DELETE SET NULL, related TEXT,
    from_addr TEXT, to_addr TEXT, subject TEXT, body TEXT, message_id TEXT, in_reply_to TEXT,
    status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','failed','received')), error TEXT,
    read_at TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_emails ON emails(company_id, created_at);
  CREATE INDEX idx_emails_cand ON emails(candidate_id);
  CREATE INDEX idx_emails_msgid ON emails(message_id);
  CREATE TABLE kv_state (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE password_resets (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  `,
  // 6 — Candidate-initiated WhatsApp interview conversations
  `
  CREATE TABLE interview_channel_sessions (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL, interview_id TEXT NOT NULL UNIQUE REFERENCES interviews(id) ON DELETE CASCADE,
    channel TEXT NOT NULL CHECK (channel IN ('whatsapp','phone')), recipient TEXT NOT NULL, provider_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('awaiting_consent','active','completed','stopped')),
    last_message_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX idx_channel_session_active_sender
    ON interview_channel_sessions(channel, provider_id, recipient) WHERE state IN ('awaiting_consent','active');
  CREATE TABLE interview_channel_events (
    id TEXT PRIMARY KEY, channel TEXT NOT NULL, provider_event_id TEXT NOT NULL UNIQUE,
    interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE, action TEXT NOT NULL,
    question_id TEXT, payload TEXT, status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','done')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')), processed_at TEXT
  );
  `,
  // 7 — Live video interviews and private HR evaluations
  `
  ALTER TABLE interviews ADD COLUMN scheduled_at TEXT;
  ALTER TABLE interviews ADD COLUMN meeting_duration_min INTEGER;
  ALTER TABLE interviews ADD COLUMN meeting_status TEXT NOT NULL DEFAULT 'none'
    CHECK (meeting_status IN ('none','scheduled','confirmed','in_progress','completed','missed','cancelled'));
  ALTER TABLE interviews ADD COLUMN live_room_name TEXT;
  CREATE UNIQUE INDEX idx_interviews_live_room ON interviews(live_room_name) WHERE live_room_name IS NOT NULL;
  CREATE TABLE interview_participants (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
    identity TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('hr','candidate')),
    display_name TEXT NOT NULL, joined_at TEXT, left_at TEXT,
    UNIQUE(interview_id, identity)
  );
  CREATE TABLE livekit_webhook_events (
    id TEXT PRIMARY KEY, interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
    event TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE interview_evaluations (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    interview_id TEXT NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating INTEGER CHECK (rating BETWEEN 1 AND 5), notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(interview_id, user_id)
  );
  CREATE INDEX idx_interview_participants ON interview_participants(interview_id);
  CREATE INDEX idx_interview_evaluations ON interview_evaluations(company_id, interview_id);
  `,
  // 8 — authorized job-feed aggregation, moderation, provenance, and run history
  `
  CREATE TABLE aggregator_sources (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    source_key TEXT NOT NULL, feed_url TEXT NOT NULL, feed_format TEXT NOT NULL CHECK (feed_format IN ('rss','atom','json')),
    api_key_env TEXT, field_map TEXT NOT NULL DEFAULT '{}',
    terms_url TEXT NOT NULL, rights_basis TEXT NOT NULL CHECK (rights_basis IN ('official_rss','official_api','written_permission')),
    rights_note TEXT NOT NULL, rights_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (rights_confirmed IN (0,1)),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
    poll_interval_min INTEGER NOT NULL DEFAULT 360 CHECK (poll_interval_min BETWEEN 15 AND 1440),
    last_attempt_at TEXT, last_success_at TEXT, last_error TEXT,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(company_id, source_key), UNIQUE(id, company_id)
  );
  CREATE INDEX idx_aggregator_sources_due ON aggregator_sources(enabled, rights_confirmed, last_attempt_at);

  CREATE TABLE aggregator_jobs (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL, title TEXT NOT NULL, employer TEXT, location TEXT, employment_type TEXT,
    description TEXT, salary_min REAL, salary_max REAL, currency TEXT, published_at TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','removed')),
    moderated_by TEXT REFERENCES users(id) ON DELETE SET NULL, moderated_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(company_id, fingerprint), UNIQUE(id, company_id)
  );
  CREATE INDEX idx_aggregator_jobs_status ON aggregator_jobs(company_id, status, published_at);

  CREATE TABLE aggregator_job_sources (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL,
    job_id TEXT NOT NULL, source_id TEXT NOT NULL, external_id TEXT, canonical_url TEXT NOT NULL,
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(job_id, company_id) REFERENCES aggregator_jobs(id, company_id) ON DELETE CASCADE,
    FOREIGN KEY(source_id, company_id) REFERENCES aggregator_sources(id, company_id) ON DELETE CASCADE,
    UNIQUE(source_id, external_id), UNIQUE(source_id, canonical_url)
  );
  CREATE INDEX idx_aggregator_job_sources_job ON aggregator_job_sources(company_id, job_id, last_seen_at);

  CREATE TABLE aggregator_runs (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES aggregator_sources(id) ON DELETE CASCADE,
    trigger TEXT NOT NULL CHECK (trigger IN ('manual','schedule')),
    status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed')),
    found_count INTEGER NOT NULL DEFAULT 0, imported_count INTEGER NOT NULL DEFAULT 0,
    updated_count INTEGER NOT NULL DEFAULT 0, skipped_count INTEGER NOT NULL DEFAULT 0,
    error TEXT, started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT
  );
  CREATE INDEX idx_aggregator_runs_source ON aggregator_runs(company_id, source_id, id DESC);
  `,
  // 9 — partner API submissions with per-listing rights attestation
  `
  ALTER TABLE aggregator_jobs ADD COLUMN origin TEXT NOT NULL DEFAULT 'feed' CHECK (origin IN ('feed','partner_api'));
  ALTER TABLE aggregator_jobs ADD COLUMN source_url TEXT;
  ALTER TABLE aggregator_jobs ADD COLUMN source_name TEXT;
  ALTER TABLE aggregator_jobs ADD COLUMN rights_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (rights_confirmed IN (0,1));
  ALTER TABLE aggregator_jobs ADD COLUMN rights_note TEXT;
  ALTER TABLE aggregator_jobs ADD COLUMN terms_url TEXT;
  ALTER TABLE aggregator_jobs ADD COLUMN external_id TEXT;
  CREATE UNIQUE INDEX idx_aggregator_jobs_external ON aggregator_jobs(company_id, external_id) WHERE external_id IS NOT NULL;
  CREATE INDEX idx_aggregator_jobs_partner_fresh ON aggregator_jobs(company_id, origin, updated_at);
  `,
  // 10 — Vacancy Crawler: mənbələr, işləmə tarixçəsi, mənbə elanları (posting) və birləşdirilmiş vakansiyalar (job).
  // Şirkətlərdən (tenant) asılı deyil — ümumi bazar məlumatıdır. Əlaqə nömrəsi/e-poçt saxlanılmır.
  `
  CREATE TABLE crawl_sources (
    id TEXT PRIMARY KEY, name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused_robots','paused_tos','paused_blocked','paused_error','opt_out','disabled')),
    status_reason TEXT, paused_until TEXT, ai_allowed INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT, last_ok_at TEXT, last_error TEXT, consecutive_errors INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE crawl_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, trigger TEXT NOT NULL DEFAULT 'schedule',
    started_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','partial','stopped','error','skipped')),
    listed INTEGER NOT NULL DEFAULT 0, fetched INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, note TEXT
  );
  CREATE INDEX idx_crawl_runs ON crawl_runs(source_id, started_at);
  CREATE TABLE crawl_jobs (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, title_norm TEXT NOT NULL, company TEXT, company_norm TEXT NOT NULL DEFAULT '',
    city TEXT, city_norm TEXT NOT NULL DEFAULT '', description TEXT, salary_min REAL, salary_max REAL, salary_currency TEXT,
    employment_type TEXT, remote INTEGER NOT NULL DEFAULT 0, posted_at TEXT, valid_through TEXT, ai_allowed INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
    sources_count INTEGER NOT NULL DEFAULT 1, first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at TEXT NOT NULL DEFAULT (datetime('now')), archived_at TEXT
  );
  CREATE INDEX idx_crawl_jobs_match ON crawl_jobs(company_norm, city_norm, status);
  CREATE INDEX idx_crawl_jobs_status ON crawl_jobs(status, posted_at);
  CREATE TABLE crawl_postings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, external_id TEXT NOT NULL, url TEXT NOT NULL,
    origin_url TEXT, origin_name TEXT, job_id TEXT REFERENCES crawl_jobs(id) ON DELETE SET NULL,
    title TEXT NOT NULL, company TEXT, city TEXT, description TEXT, salary_min REAL, salary_max REAL, salary_currency TEXT,
    employment_type TEXT, remote INTEGER NOT NULL DEFAULT 0, posted_at TEXT, valid_through TEXT, list_lastmod TEXT,
    content_hash TEXT NOT NULL, ai_allowed INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','removed')), closed_reason TEXT,
    first_seen_at TEXT NOT NULL DEFAULT (datetime('now')), last_seen_at TEXT NOT NULL DEFAULT (datetime('now')), closed_at TEXT,
    UNIQUE (source_id, external_id)
  );
  CREATE INDEX idx_crawl_postings_job ON crawl_postings(job_id);
  CREATE INDEX idx_crawl_postings_status ON crawl_postings(source_id, status, last_seen_at);
  CREATE TABLE crawl_http_cache (
    url TEXT PRIMARY KEY, etag TEXT, last_modified TEXT, status INTEGER, fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE crawl_meta (key TEXT PRIMARY KEY, value TEXT);
  `,
  // 11 — Crawler: elan səhifəsinin son dəfə yükləndiyi vaxt (lastmod verməyən saytlarda hər gecə yenidən yükləməmək üçün)
  `
  ALTER TABLE crawl_postings ADD COLUMN fetched_at TEXT;
  `,
  // 12 — Birləşmə: crawler-in birləşdirilmiş vakansiyaları aqreqatorun moderasiya/dərc qatına düşür
  // (crawl_job_id ilə bağlı; ai_allowed = mənbə AI istifadəsinə icazə verirmi)
  `
  ALTER TABLE aggregator_jobs ADD COLUMN crawl_job_id TEXT;
  ALTER TABLE aggregator_jobs ADD COLUMN ai_allowed INTEGER NOT NULL DEFAULT 1;
  CREATE UNIQUE INDEX idx_aggregator_jobs_crawl ON aggregator_jobs(company_id, crawl_job_id) WHERE crawl_job_id IS NOT NULL;
  `,
  // 13 — Məzuniyyət: işçi üzrə illik hüquq və keçən ildən qalıq, məzuniyyət qeydləri/sorğuları,
  // işçinin öz qalığını görməsi üçün şəxsi link (/m/:token)
  `
  ALTER TABLE companies ADD COLUMN leave_days_default REAL NOT NULL DEFAULT 21;
  ALTER TABLE employees ADD COLUMN leave_days_per_year REAL;
  ALTER TABLE employees ADD COLUMN leave_carryover REAL NOT NULL DEFAULT 0;
  ALTER TABLE employees ADD COLUMN leave_carryover_year INTEGER;
  CREATE TABLE leave_records (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    type TEXT NOT NULL DEFAULT 'annual' CHECK (type IN ('annual','sick','unpaid','other')),
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, days REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected','cancelled')),
    source TEXT NOT NULL DEFAULT 'hr' CHECK (source IN ('hr','employee')), note TEXT, decision_note TEXT,
    created_by TEXT, decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_leave_emp ON leave_records(company_id, employee_id, start_date);
  CREATE INDEX idx_leave_status ON leave_records(company_id, status);
  CREATE TABLE employee_links (
    id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
    created_by TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_seen_at TEXT
  );
  CREATE INDEX idx_employee_links ON employee_links(employee_id, status);
  `,
];

export const mediaDir = path.join(config.dataDir, 'media');

// Daxili bildiriş (HR paneli). dedupe_key eyni hadisənin təkrar yazılmasının qarşısını alır.
// Yeni bildiriş açıq paneldə dərhal (SSE ilə) görünür.
export function notify(companyId, { kind, title, body = null, link = null, dedupeKey = null, userId = null }) {
  const r = run('INSERT OR IGNORE INTO notifications (company_id, user_id, kind, title, body, link, dedupe_key) VALUES (?,?,?,?,?,?,?)',
    companyId, userId, kind, String(title).slice(0, 300), body ? String(body).slice(0, 2000) : null, link, dedupeKey);
  if (r.changes) {
    const n = db.prepare('SELECT id, kind, title, body, link, created_at FROM notifications WHERE id = ?').get(Number(r.lastInsertRowid));
    publish(companyId, 'notification', { ...n, unread: unreadCount(companyId) });
  }
}
export const unreadCount = (companyId) => db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE company_id = ? AND read_at IS NULL').get(companyId).n;

function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const current = db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations').get().v;
  MIGRATIONS.forEach((sql, i) => {
    const version = i + 1;
    if (version <= current) return;
    tx(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, datetime('now'))").run(version);
    });
  });
}

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const id = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;
export const one = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);
export const json = (v, d = null) => {
  if (v === null || v === undefined || v === '') return d;
  try { return JSON.parse(v); } catch { return d; }
};

export function audit(req, action, entity, entityId, meta) {
  run(
    'INSERT INTO audit_logs (company_id, user_id, action, entity, entity_id, meta, ip) VALUES (?,?,?,?,?,?,?)',
    req?.user?.company_id ?? req?.companyId ?? null, req?.user?.id ?? null, action, entity ?? null, entityId ?? null,
    meta ? JSON.stringify(meta) : null, req?.ip ?? null,
  );
}

migrate();
