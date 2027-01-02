// The browser's only network writes: the PayPal checkout, the entitlement read
// and the gated model-download request. Every payload is small, text-only JSON —
// no image bytes and no file uploads, which `no-upload-path.test.ts` enforces by
// scanning this directory's siblings for upload constructs.
//
// All of it is best-effort: a null return means "could not ask", never "denied".

import type { EntitlementSummary } from '../../domain/entitlements/access';

export interface ModelDownloadGrant {
  token: string;
  url: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  expiresAt: number;
}

export interface CheckoutOrder {
  orderId: string;
  approveUrl: string;
  productId: string;
  amountCents: number;
}

async function apiJson<T>(
  account: string,
  path: string,
  init: RequestInit = {},
): Promise<T | null> {
  try {
    const response = await fetch(new URL(path, window.location.origin).toString(), {
      ...init,
      headers: {
        Accept: 'application/json',
        'X-Account-Id': account,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchEntitlementSummary(account: string): Promise<EntitlementSummary | null> {
  return apiJson<EntitlementSummary>(account, '/api/v1/entitlements/summary');
}

/** `denied` is an explicit "no purchase", which the UI turns into an offer. */
export async function requestModelDownload(
  account: string,
  modelId: string,
): Promise<{ grant: ModelDownloadGrant } | { denied: true } | null> {
  try {
    const response = await fetch(
      new URL(`/api/v1/models/${encodeURIComponent(modelId)}`, window.location.origin).toString(),
      { headers: { Accept: 'application/json', 'X-Account-Id': account } },
    );
    if (response.status === 402 || response.status === 403) return { denied: true };
    if (!response.ok) return null;
    const grant = (await response.json()) as ModelDownloadGrant;
    return grant?.url ? { grant } : null;
  } catch {
    return null;
  }
}

export async function createCheckoutOrder(
  account: string,
  productId: string,
): Promise<CheckoutOrder | null> {
  return apiJson<CheckoutOrder>(account, '/api/v1/checkout/order', {
    method: 'POST',
    body: JSON.stringify({ productId }),
  });
}

export interface SubscriptionCheckout {
  subscriptionId: string;
  approveUrl: string;
  productId: string;
  amountCents: number;
}

export async function createSubscriptionCheckout(
  account: string,
): Promise<SubscriptionCheckout | null> {
  return apiJson<SubscriptionCheckout>(account, '/api/v1/checkout/subscription', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function captureCheckoutOrder(
  account: string,
  orderId: string,
): Promise<EntitlementSummary | null> {
  const result = await apiJson<{ summary?: EntitlementSummary }>(
    account,
    '/api/v1/checkout/capture',
    { method: 'POST', body: JSON.stringify({ orderId }) },
  );
  return result?.summary ?? null;
}
