// SQLite (Node daxili node:sqlite) — əlavə native asılılıq olmadan. Hər cədvəldə company_id (tenant izolyasiyası).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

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
];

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
