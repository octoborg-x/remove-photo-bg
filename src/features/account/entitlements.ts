// Client-side view of the Worker's entitlement rows.
//
// There is no login yet, so an account is a random id generated once per device
// and stored locally. The Worker keys entitlements by it; the id travels in the
// X-Account-Id header. This is a convenience identity, not authentication — see
// docs/operations/PAYPAL_SETUP.md for the limitation and the migration path to
// real sessions.
//
// Every call is best-effort. When the API is unreachable (static preview, `vite
// dev`, offline) the app keeps its current behaviour instead of locking a user
// out of a feature because a fetch failed.

import {
  captureCheckoutOrder,
  createCheckoutOrder,
  createSubscriptionCheckout,
  fetchEntitlementSummary,
  requestModelDownload,
} from '../../adapters/billing/client';
import type { EntitlementSummary } from '../../domain/entitlements/access';
import { STUDIO_MONTHLY, type CheckoutProductId } from '../../domain/pricing/packs';

export const ACCOUNT_ID_KEY = 'remove-bg:account-id';
export const ENTITLEMENTS_CACHE_KEY = 'remove-bg:entitlements';
/** Fired on window after a fresh summary lands, so the UI can re-render. */
export const ENTITLEMENTS_EVENT = 'remove-bg:entitlements-changed';

export type { EntitlementSummary };

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** A stable per-device account id. */
export function accountId(): string {
  const store = storage();
  const existing = store?.getItem(ACCOUNT_ID_KEY);
  if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  try {
    store?.setItem(ACCOUNT_ID_KEY, generated);
  } catch {
    // Private mode: the id lives for this page view only.
  }
  return generated;
}

function isSummary(value: unknown): value is EntitlementSummary {
  if (!value || typeof value !== 'object') return false;
  const summary = value as Partial<EntitlementSummary>;
  return (
    typeof summary.userId === 'string' &&
    typeof summary.automation === 'boolean' &&
    Array.isArray(summary.packs) &&
    Array.isArray(summary.models)
  );
}

export function cachedEntitlements(): EntitlementSummary | null {
  try {
    const raw = storage()?.getItem(ENTITLEMENTS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isSummary(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveEntitlements(summary: EntitlementSummary): void {
  try {
    storage()?.setItem(ENTITLEMENTS_CACHE_KEY, JSON.stringify(summary));
  } catch {
    // Best effort: the next refresh re-reads it from the API.
  }
  window.dispatchEvent(new CustomEvent(ENTITLEMENTS_EVENT, { detail: summary }));
}

/** `unknown` is not `locked`: an unreachable API must not take a feature away. */
export function automationAccess(): 'entitled' | 'locked' | 'unknown' {
  const summary = cachedEntitlements();
  if (!summary) return 'unknown';
  return summary.automation ? 'entitled' : 'locked';
}

export function isModelEntitled(modelId: string): boolean {
  const summary = cachedEntitlements();
  if (!summary) return false;
  return summary.models.includes(modelId) || (summary.grantedModels ?? []).includes(modelId);
}

/** Refresh the cached summary. Returns null when the API is unavailable; the
 *  cache is left untouched in that case. */
export async function refreshEntitlements(): Promise<EntitlementSummary | null> {
  const summary = await fetchEntitlementSummary(accountId());
  if (!summary || !isSummary(summary)) return null;
  saveEntitlements(summary);
  return summary;
}

/** Ask the Worker for a single-use download URL. A refusal comes back as
 *  `denied` so the UI can offer the pack instead of a retry. */
export function requestEntitledModelDownload(modelId: string) {
  return requestModelDownload(accountId(), modelId);
}

/** Start a purchase and return the PayPal approval URL to navigate to. The
 *  monthly tier uses PayPal Subscriptions, everything else an Orders capture. */
export async function startVipCheckout(productId: CheckoutProductId): Promise<string | null> {
  const account = accountId();
  const result =
    productId === STUDIO_MONTHLY.id
      ? await createSubscriptionCheckout(account)
      : await createCheckoutOrder(account, productId);
  return result?.approveUrl ?? null;
}

/** Capture after PayPal sends the buyer back. The server is the only one that
 *  writes an entitlement; this just asks it to. */
export async function captureCheckout(orderId: string): Promise<EntitlementSummary | null> {
  const summary = await captureCheckoutOrder(accountId(), orderId);
  if (!summary || !isSummary(summary)) return null;
  saveEntitlements(summary);
  return summary;
}

/** PayPal returns the buyer with `?checkout=success&token=<orderId>`. */
export function checkoutReturn(search: string): { orderId: string | null; cancelled: boolean } {
  const params = new URLSearchParams(search);
  const cancelled = params.get('checkout') === 'cancelled';
  const orderId = params.get('checkout') === 'success' ? params.get('token') : null;
  return { orderId: orderId && /^[A-Za-z0-9-]{6,64}$/.test(orderId) ? orderId : null, cancelled };
}
