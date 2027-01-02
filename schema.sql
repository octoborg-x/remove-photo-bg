-- D1 schema for SmartCutAI (reference copy of migrations/).
--
-- The Worker only stores entitlements, model grants, download tokens and
-- webhook idempotency: inference runs in the browser, so there are no uploads,
-- batch jobs, quotas or result exports to keep server-side. Apply migrations
-- with `npm run cf:d1:migrate:remote` (or :local); do not run this file by hand
-- against a database that already has the migration applied.

CREATE TABLE IF NOT EXISTS entitlements (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  paypal_order_id TEXT NOT NULL UNIQUE,
  product         TEXT NOT NULL,
  amount_cents    INTEGER NOT NULL,
  captured_at     INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  granted_at      INTEGER,
  status          TEXT NOT NULL DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS idx_entitlements_user ON entitlements(user_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS model_grants (
  user_id        TEXT NOT NULL,
  model_id       TEXT NOT NULL,
  entitlement_id TEXT,
  granted_at     INTEGER NOT NULL,
  PRIMARY KEY (user_id, model_id)
);

CREATE TABLE IF NOT EXISTS download_tokens (
  token          TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  model_id       TEXT NOT NULL,
  entitlement_id TEXT,
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  consumed_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_download_tokens_expiry ON download_tokens(expires_at);

CREATE TABLE IF NOT EXISTS subscriptions (
  provider_subscription_id TEXT PRIMARY KEY,
  user_id                  TEXT NOT NULL,
  status                   TEXT NOT NULL,
  current_period_end       INTEGER NOT NULL,
  created_at               INTEGER NOT NULL,
  updated_at               INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  provider     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  event_type   TEXT NOT NULL,
  payload      TEXT NOT NULL,
  processed    INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  processed_at INTEGER,
  UNIQUE(provider, event_id)
);
