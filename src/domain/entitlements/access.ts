// Pure access rules over the D1 `entitlements` / `model_grants` /
// `subscriptions` rows.
//
// Two separate questions, with deliberately different answers:
//  - Can this account download this model *now*?  An active pack, an active
//    monthly subscription, or the model was already granted by an earlier
//    successful download (a lapse never claws back something already received).
//  - Is Automation unlocked?  Any purchase, ever. It is a one-time perk, not a
//    lease, so it survives expiry.

import { packModelIds, productModelIds, vipPackById } from '../pricing/packs';

export type EntitlementStatus = 'active' | 'refunded' | 'revoked';

export interface EntitlementRow {
  id: string;
  userId: string;
  paypalOrderId: string;
  product: string;
  amountCents: number;
  capturedAt: number;
  expiresAt: number;
  grantedAt: number | null;
  status: string;
}

export interface ModelGrant {
  userId: string;
  modelId: string;
  grantedAt: number;
}

/** A PayPal subscription to the flat monthly tier. */
export interface SubscriptionRow {
  userId: string;
  providerSubscriptionId: string;
  status: string;
  /** End of the paid period. A lapsed row grants nothing new. */
  currentPeriodEnd: number;
}

const LIVE_SUBSCRIPTION_STATES = new Set(['ACTIVE', 'APPROVED']);

export function subscriptionLive(row: SubscriptionRow, now: number): boolean {
  return LIVE_SUBSCRIPTION_STATES.has(row.status) && row.currentPeriodEnd > now;
}

/** The monthly tier grants every pack while it is paid up. */
export function activeSubscription(
  rows: readonly SubscriptionRow[],
  now: number,
): SubscriptionRow | null {
  return rows.find((row) => subscriptionLive(row, now)) ?? null;
}

/** `active` — a live purchase covers the model. `granted` — it was downloaded
 *  while entitled and may always be re-fetched. `none` — not entitled. */
export type ModelAccess = 'active' | 'granted' | 'none';

function isLive(row: EntitlementRow, now: number): boolean {
  return row.status === 'active' && row.expiresAt > now;
}

/** Models the account may acquire right now, across every live purchase and an
 *  active subscription. */
export function activeModelIds(
  rows: readonly EntitlementRow[],
  now: number,
  subscriptions: readonly SubscriptionRow[] = [],
): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (!isLive(row, now)) continue;
    for (const modelId of productModelIds(row.product)) ids.add(modelId);
  }
  if (activeSubscription(subscriptions, now)) {
    for (const modelId of productModelIds('studio_monthly')) ids.add(modelId);
  }
  return [...ids];
}

/** Packs with an unexpired purchase. */
export function activePackIds(rows: readonly EntitlementRow[], now: number): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (isLive(row, now) && vipPackById(row.product)) ids.add(row.product);
  }
  return [...ids];
}

export function modelAccess(
  rows: readonly EntitlementRow[],
  grants: readonly ModelGrant[],
  modelId: string,
  now: number,
  subscriptions: readonly SubscriptionRow[] = [],
): ModelAccess {
  if (activeModelIds(rows, now, subscriptions).includes(modelId)) return 'active';
  if (grants.some((grant) => grant.modelId === modelId)) return 'granted';
  return 'none';
}

/** The download gate's decision: an active pack, or an earlier grant. */
export function canDownloadModel(
  rows: readonly EntitlementRow[],
  grants: readonly ModelGrant[],
  modelId: string,
  now: number,
  subscriptions: readonly SubscriptionRow[] = [],
): boolean {
  return modelAccess(rows, grants, modelId, now, subscriptions) !== 'none';
}

/** The entitlement that should record the download (the live one, else the one
 *  that granted it). Null when the model is not accessible. */
export function grantingEntitlement(
  rows: readonly EntitlementRow[],
  grants: readonly ModelGrant[],
  modelId: string,
  now: number,
  subscriptions: readonly SubscriptionRow[] = [],
): EntitlementRow | null {
  const live = rows.find(
    (row) => isLive(row, now) && productModelIds(row.product).includes(modelId),
  );
  if (live) return live;
  // A subscription grant is recorded without an entitlement id: there is no
  // single purchase row to point at.
  if (activeSubscription(subscriptions, now)) return null;
  if (!grants.some((grant) => grant.modelId === modelId)) return null;
  const granting = rows.find((row) => packModelIds(row.product).includes(modelId));
  return granting ?? null;
}

/** Automation is a permanent perk of any purchase. A revoked (fraud) row is the
 *  one exception: it never unlocked anything for long. */
export function automationUnlocked(
  rows: readonly EntitlementRow[],
  subscriptions: readonly SubscriptionRow[] = [],
  now = Date.now(),
): boolean {
  if (activeSubscription(subscriptions, now)) return true;
  return rows.some((row) => row.status !== 'revoked');
}

/** Latest expiry across live purchases, or null. */
export function activeUntil(rows: readonly EntitlementRow[], now: number): number | null {
  const live = rows.filter((row) => isLive(row, now));
  if (live.length === 0) return null;
  return Math.max(...live.map((row) => row.expiresAt));
}

export interface EntitlementSummary {
  userId: string;
  automation: boolean;
  /** Packs with an unexpired purchase. */
  packs: string[];
  /** Models acquirable now. */
  models: string[];
  /** Models already granted, including packs that have since lapsed. */
  grantedModels: string[];
  activeUntil: number | null;
  purchases: number;
  /** True while the monthly tier is paid up. */
  subscription: boolean;
  subscriptionUntil: number | null;
}

export function entitlementSummary(
  userId: string,
  rows: readonly EntitlementRow[],
  grants: readonly ModelGrant[],
  now: number,
  subscriptions: readonly SubscriptionRow[] = [],
): EntitlementSummary {
  const subscription = activeSubscription(subscriptions, now);
  return {
    userId,
    automation: automationUnlocked(rows, subscriptions, now),
    packs: activePackIds(rows, now),
    models: activeModelIds(rows, now, subscriptions),
    grantedModels: [...new Set(grants.map((grant) => grant.modelId))],
    activeUntil: activeUntil(rows, now),
    purchases: rows.length,
    subscription: subscription !== null,
    subscriptionUntil: subscription?.currentPeriodEnd ?? null,
  };
}
