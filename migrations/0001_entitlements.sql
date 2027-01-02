-- 0001 — entitlements, per-model grants and single-use download tokens.
--
-- Apply with:
--   npx wrangler d1 migrations apply smartcutai-db --local
--   npx wrangler d1 migrations apply smartcutai-db --remote

CREATE TABLE IF NOT EXISTS entitlements (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  -- Idempotency: one PayPal order can never grant twice.
  paypal_order_id TEXT NOT NULL UNIQUE,
  -- Pack id from src/domain/pricing/packs.ts ('vip_pack_lowest', …).
  product         TEXT NOT NULL,
  amount_cents    INTEGER NOT NULL,
  captured_at     INTEGER NOT NULL,
  -- captured_at + 30 days, set by us: PayPal knows the money moved, not how
  -- long the purchase should keep granting new downloads.
  expires_at      INTEGER NOT NULL,
  -- Set on the first successful model download; never cleared.
  granted_at      INTEGER,
  status          TEXT NOT NULL DEFAULT 'active'
);

CREATE INDEX IF NOT EXISTS idx_entitlements_user ON entitlements(user_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_entitlements_order ON entitlements(paypal_order_id);

-- A model that was downloaded while entitled stays re-downloadable for that
-- account forever, even after the purchase expires.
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
  -- Spent once the object's final byte has been streamed, not on the first
  -- Range request: a large pack is routinely resumed in several requests.
  consumed_at    INTEGER
);

CREATE INDEX IF NOT EXISTS idx_download_tokens_expiry ON download_tokens(expires_at);

-- Webhook idempotency (PayPal retries anything it does not get a 2xx for).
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
