-- 0002 — the flat monthly tier (PayPal subscription).
--
-- One row per PayPal subscription. `status` is PayPal's own state
-- (ACTIVE / SUSPENDED / CANCELLED / EXPIRED) and `current_period_end` is the
-- next billing time PayPal reports. Access rules read both (see
-- src/domain/entitlements/access.ts): a lapsed row grants nothing new, and the
-- models already downloaded keep working.

CREATE TABLE IF NOT EXISTS subscriptions (
  provider_subscription_id TEXT PRIMARY KEY,
  user_id                  TEXT NOT NULL,
  status                   TEXT NOT NULL,
  current_period_end       INTEGER NOT NULL,
  created_at               INTEGER NOT NULL,
  updated_at               INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id, updated_at DESC);
