-- Website to MD — first schema. Applied with:
--   npx wrangler d1 migrations apply <db> --env preview --remote
--   npx wrangler d1 migrations apply <db> --env production --remote

-- Sign-in sessions (Google OAuth; a session id is an opaque token, never an email).
CREATE TABLE IF NOT EXISTS auth_sessions (
  session_id     TEXT PRIMARY KEY,
  email          TEXT NOT NULL,
  tier           TEXT NOT NULL DEFAULT 'free',
  plan_status    TEXT NOT NULL DEFAULT 'free',
  current_period_end INTEGER,
  provider       TEXT,
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL
);

-- The account's entitlement, granted by the signed webhook only.
CREATE TABLE IF NOT EXISTS plans (
  session_id     TEXT PRIMARY KEY,
  tier           TEXT NOT NULL,
  status         TEXT NOT NULL,
  provider       TEXT,
  provider_order_id TEXT,
  current_period_end INTEGER,
  updated_at     INTEGER NOT NULL
);

-- One row per provider order per mode; the idempotency key of every grant.
CREATE TABLE IF NOT EXISTS orders (
  provider            TEXT NOT NULL,
  provider_order_id   TEXT NOT NULL,
  mode                TEXT NOT NULL,
  session_id          TEXT,
  project_id          TEXT,
  tier                TEXT,
  amount_usd          INTEGER,
  currency            TEXT,
  status              TEXT NOT NULL,
  created_at          INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_order_id, mode)
);

-- Metered allowances: one row per subject per calendar month (or day).
CREATE TABLE IF NOT EXISTS usage_counters (
  subject    TEXT NOT NULL,
  bucket     TEXT NOT NULL,
  count      INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (subject, bucket)
);

-- Batch documentation crawls: one row per job, polled by the tool.
CREATE TABLE IF NOT EXISTS crawl_jobs (
  job_id        TEXT PRIMARY KEY,
  session_id    TEXT,
  sitemap       TEXT,
  site          TEXT,
  plan          TEXT NOT NULL DEFAULT 'free',
  pages_total   INTEGER NOT NULL DEFAULT 0,
  pages_done    INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL,
  failure_report TEXT,
  result_json   TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- Opaque per-visitor daily allowance for the free single-page fetch path.
CREATE TABLE IF NOT EXISTS visitors (
  cookie      TEXT PRIMARY KEY,
  day         TEXT NOT NULL,
  crawl_count INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

-- The platform's event stream, one row per reported event.
-- Column set matches backend/trial-task.mjs (id is an evs_ digest, occurred_at ISO).
CREATE TABLE IF NOT EXISTS shipsite_events (
  id          TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  name        TEXT NOT NULL,
  path        TEXT,
  props       TEXT,
  sid         TEXT
);

-- Contact form messages, read from the Studio contact inbox.
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  email      TEXT,
  message    TEXT NOT NULL,
  plan       TEXT
);

CREATE INDEX IF NOT EXISTS idx_shipsite_events_created ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_contact_created ON shipsite_contact_messages (created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_session ON crawl_jobs (session_id, created_at);
