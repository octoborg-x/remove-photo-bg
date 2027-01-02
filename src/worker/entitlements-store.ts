// D1 access for entitlements, model grants and download tokens.
//
// Every query is scoped by account id. The tables are declared in
// migrations/0001_entitlements.sql (and mirrored in schema.sql).

import type { D1Database } from '@cloudflare/workers-types';
import type {
  EntitlementRow,
  ModelGrant,
  SubscriptionRow,
} from '../domain/entitlements/access.js';
import { ENTITLEMENT_TTL_MS } from '../domain/pricing/packs.js';

export const DOWNLOAD_TOKEN_TTL_MS = 45 * 60 * 1000;

export interface AccessRows {
  entitlements: EntitlementRow[];
  grants: ModelGrant[];
  subscriptions: SubscriptionRow[];
}

interface EntitlementDbRow {
  id: string;
  user_id: string;
  paypal_order_id: string;
  product: string;
  amount_cents: number;
  captured_at: number;
  expires_at: number;
  granted_at: number | null;
  status: string;
}

function toEntitlement(row: EntitlementDbRow): EntitlementRow {
  return {
    id: row.id,
    userId: row.user_id,
    paypalOrderId: row.paypal_order_id,
    product: row.product,
    amountCents: row.amount_cents,
    capturedAt: row.captured_at,
    expiresAt: row.expires_at,
    grantedAt: row.granted_at,
    status: row.status,
  };
}

export async function loadAccess(db: D1Database, userId: string): Promise<AccessRows> {
  const [entitlements, grants, subscriptions] = await Promise.all([
    db
      .prepare(
        `SELECT id, user_id, paypal_order_id, product, amount_cents, captured_at,
                expires_at, granted_at, status
           FROM entitlements
          WHERE user_id = ?
          ORDER BY captured_at DESC`,
      )
      .bind(userId)
      .all<EntitlementDbRow>(),
    db
      .prepare('SELECT user_id, model_id, granted_at FROM model_grants WHERE user_id = ?')
      .bind(userId)
      .all<{ user_id: string; model_id: string; granted_at: number }>(),
    db
      .prepare(
        `SELECT user_id, provider_subscription_id, status, current_period_end
           FROM subscriptions WHERE user_id = ?`,
      )
      .bind(userId)
      .all<{
        user_id: string;
        provider_subscription_id: string;
        status: string;
        current_period_end: number;
      }>(),
  ]);
  return {
    entitlements: (entitlements.results ?? []).map(toEntitlement),
    grants: (grants.results ?? []).map((row) => ({
      userId: row.user_id,
      modelId: row.model_id,
      grantedAt: row.granted_at,
    })),
    subscriptions: (subscriptions.results ?? []).map((row) => ({
      userId: row.user_id,
      providerSubscriptionId: row.provider_subscription_id,
      status: row.status,
      currentPeriodEnd: row.current_period_end,
    })),
  };
}

/** Record the monthly tier's billing state. Keyed by PayPal's subscription id so
 *  a replayed webhook updates the same row instead of adding a second one. */
export async function upsertSubscription(
  db: D1Database,
  facts: { subscriptionId: string; userId: string; status: string; currentPeriodEnd: number },
): Promise<void> {
  if (!facts.subscriptionId || !facts.userId) return;
  await db
    .prepare(
      `INSERT INTO subscriptions
         (provider_subscription_id, user_id, status, current_period_end, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(provider_subscription_id) DO UPDATE SET
         status = excluded.status,
         current_period_end = excluded.current_period_end,
         updated_at = excluded.updated_at`,
    )
    .bind(
      facts.subscriptionId,
      facts.userId,
      facts.status,
      facts.currentPeriodEnd,
      Date.now(),
    )
    .run();
}

export interface GrantPurchaseInput {
  userId: string;
  orderId: string;
  productId: string;
  amountCents: number;
  capturedAt: number;
}

export type GrantOutcome = 'created' | 'duplicate';

/** Write the entitlement row for a captured order. The unique index on
 *  `paypal_order_id` is the idempotency guarantee: a repeated capture (a
 *  double-click, the webhook safety net racing the browser) never grants twice. */
export async function grantPurchase(db: D1Database, input: GrantPurchaseInput): Promise<GrantOutcome> {
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO entitlements
         (id, user_id, paypal_order_id, product, amount_cents, captured_at, expires_at, granted_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'active')`,
    )
    .bind(
      crypto.randomUUID(),
      input.userId,
      input.orderId,
      input.productId,
      input.amountCents,
      input.capturedAt,
      input.capturedAt + ENTITLEMENT_TTL_MS,
    )
    .run();
  return (result.meta?.changes ?? 0) > 0 ? 'created' : 'duplicate';
}

/** Flip an existing purchase's status (refund, chargeback). Never deletes the
 *  row: `granted_at` and the model grants stay, because a downloaded model
 *  cannot be taken back. */
export async function setOrderStatus(db: D1Database, orderId: string, status: string): Promise<void> {
  await db.prepare('UPDATE entitlements SET status = ? WHERE paypal_order_id = ?').bind(status, orderId).run();
}

export async function recordModelDownload(
  db: D1Database,
  input: { userId: string; modelId: string; entitlementId: string | null; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO model_grants (user_id, model_id, entitlement_id, granted_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, model_id) DO NOTHING`,
    )
    .bind(input.userId, input.modelId, input.entitlementId, input.now)
    .run();
  if (input.entitlementId) {
    await db
      .prepare('UPDATE entitlements SET granted_at = COALESCE(granted_at, ?) WHERE id = ?')
      .bind(input.now, input.entitlementId)
      .run();
  }
}

export interface DownloadTokenRow {
  token: string;
  userId: string;
  modelId: string;
  entitlementId: string | null;
  createdAt: number;
  expiresAt: number;
  consumedAt: number | null;
}

export function newDownloadToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createDownloadToken(
  db: D1Database,
  input: { userId: string; modelId: string; entitlementId: string | null; now: number },
): Promise<DownloadTokenRow> {
  const row: DownloadTokenRow = {
    token: newDownloadToken(),
    userId: input.userId,
    modelId: input.modelId,
    entitlementId: input.entitlementId,
    createdAt: input.now,
    expiresAt: input.now + DOWNLOAD_TOKEN_TTL_MS,
    consumedAt: null,
  };
  await db
    .prepare(
      `INSERT INTO download_tokens
         (token, user_id, model_id, entitlement_id, created_at, expires_at, consumed_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    )
    .bind(row.token, row.userId, row.modelId, row.entitlementId, row.createdAt, row.expiresAt)
    .run();
  return row;
}

export async function findDownloadToken(db: D1Database, token: string): Promise<DownloadTokenRow | null> {
  const row = await db
    .prepare(
      `SELECT token, user_id, model_id, entitlement_id, created_at, expires_at, consumed_at
         FROM download_tokens WHERE token = ?`,
    )
    .bind(token)
    .first<{
      token: string;
      user_id: string;
      model_id: string;
      entitlement_id: string | null;
      created_at: number;
      expires_at: number;
      consumed_at: number | null;
    }>();
  if (!row) return null;
  return {
    token: row.token,
    userId: row.user_id,
    modelId: row.model_id,
    entitlementId: row.entitlement_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
  };
}

export async function consumeDownloadToken(db: D1Database, token: string, now: number): Promise<void> {
  await db
    .prepare('UPDATE download_tokens SET consumed_at = ? WHERE token = ? AND consumed_at IS NULL')
    .bind(now, token)
    .run();
}

export async function pruneExpiredTokens(db: D1Database, now: number): Promise<void> {
  await db.prepare('DELETE FROM download_tokens WHERE expires_at < ?').bind(now).run();
}
