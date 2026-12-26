-- Website to MD — platform auth + fulfillment tables (migration 0002).
-- shipsite_sessions and shipsite_bridge_identities are written by the
-- platform's lib/shipsite-auth.mjs when the unified Google broker is bound;
-- the site's own /api/auth/me and /api/auth/logout read the same rows.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id         TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE,
  user_sub   TEXT,
  user_email TEXT,
  host       TEXT,
  expires_at TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_bridge_identities (
  user_sub     TEXT PRIMARY KEY,
  sub          TEXT,
  email        TEXT,
  name         TEXT,
  picture      TEXT,
  updated_at_ms INTEGER
);

-- The account's entitlement, granted by the verified Stripe event only.
CREATE TABLE IF NOT EXISTS shipsite_plans (
  client_ref         TEXT PRIMARY KEY,
  tier               TEXT NOT NULL,
  status             TEXT NOT NULL,
  provider           TEXT,
  provider_order_id  TEXT,
  current_period_end INTEGER,
  updated_at         INTEGER NOT NULL
);

-- One row per order the verified Stripe events granted or changed.
CREATE TABLE IF NOT EXISTS shipsite_orders (
  order_id           TEXT PRIMARY KEY,
  provider           TEXT NOT NULL,
  provider_order_id  TEXT,
  stripe_event_id    TEXT,
  tier               TEXT,
  period             TEXT,
  buyer_email        TEXT,
  currency           TEXT,
  amount_paid        INTEGER,
  livemode           INTEGER,
  status             TEXT NOT NULL,
  subscription_id    TEXT,
  current_period_end INTEGER,
  project_id         TEXT,
  updated_at         INTEGER NOT NULL
);

-- One row per processed Stripe event id: the cross-path dedupe key for
-- /api/pay/webhook and /api/pay/relay alike.
CREATE TABLE IF NOT EXISTS shipsite_fulfilled_events (
  event_id     TEXT PRIMARY KEY,
  kind         TEXT,
  processed_at INTEGER NOT NULL
);
