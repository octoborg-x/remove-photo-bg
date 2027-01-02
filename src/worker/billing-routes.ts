// PayPal one-time checkout and the entitlement endpoints.
//
// Flow: POST /api/v1/checkout/order → buyer approves at PayPal → the browser
// returns and POSTs /api/v1/checkout/capture. The capture is the only thing that
// grants access; a client-side "payment succeeded" message is never trusted.
// The webhook is the safety net for a browser closed between approval and the
// capture write.

import { createBillingProvider, getBillingConfigFromEnv } from '../adapters/billing/factory.js';
import type { CaptureResult } from '../adapters/billing/types.js';
import { entitlementSummary } from '../domain/entitlements/access.js';
import { STUDIO_MONTHLY, vipPackById, type VipPack } from '../domain/pricing/packs.js';
import type { Env } from './env.js';
import { accountIdFrom, errorResponse, jsonResponse, requestOrigin } from './http.js';
import {
  grantPurchase,
  loadAccess,
  setOrderStatus,
  upsertSubscription,
} from './entitlements-store.js';

function providerFor(env: Env) {
  return createBillingProvider(getBillingConfigFromEnv(env as unknown as Record<string, string>));
}

function requireAccount(request: Request): { userId: string } | { response: Response } {
  const userId = accountIdFrom(request);
  if (!userId) {
    return { response: errorResponse('Missing or invalid X-Account-Id header', 401) };
  }
  return { userId };
}

/** A capture is only worth an entitlement when it actually paid for the pack it
 *  claims: same product, USD, and at least the catalogue price. */
export function validateCapture(capture: CaptureResult, pack: VipPack): string | null {
  if (capture.productId !== pack.id) {
    return `Capture is for ${capture.productId || 'an unknown product'}, not ${pack.id}`;
  }
  if (capture.currency !== 'USD') {
    return `Capture currency is ${capture.currency || 'unknown'}, expected USD`;
  }
  if (capture.amountCents < pack.priceCents) {
    return `Capture paid ${capture.amountCents} cents, expected at least ${pack.priceCents}`;
  }
  return null;
}

async function grantFromCapture(env: Env, capture: CaptureResult): Promise<Response> {
  const pack = vipPackById(capture.productId);
  if (!pack) return errorResponse('Unknown pack', 400);
  const userId = capture.userId;
  if (!userId) return errorResponse('Capture has no account id', 400);

  const problem = validateCapture(capture, pack);
  if (problem) {
    console.error(`Refusing entitlement: ${problem}`);
    return errorResponse(problem, 409);
  }

  const outcome = await grantPurchase(env.DB, {
    userId,
    orderId: capture.orderId || capture.captureId,
    productId: pack.id,
    amountCents: capture.amountCents,
    capturedAt: Date.now(),
  });
  const access = await loadAccess(env.DB, userId);
  return jsonResponse({
    granted: outcome === 'created',
    duplicate: outcome === 'duplicate',
    summary: entitlementSummary(
      userId,
      access.entitlements,
      access.grants,
      Date.now(),
      access.subscriptions,
    ),
  });
}

export async function handleCreateOrder(env: Env, request: Request): Promise<Response> {
  const account = requireAccount(request);
  if ('response' in account) return account.response;

  const body = (await request.json().catch(() => null)) as { productId?: string } | null;
  const pack = vipPackById(body?.productId);
  if (!pack) return errorResponse('Unknown pack', 400);

  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    return errorResponse(
      'PayPal is not configured on this deployment. See docs/operations/PAYPAL_SETUP.md.',
      503,
    );
  }

  const origin = env.APP_URL || requestOrigin(request);
  try {
    const order = await providerFor(env).createOrder({
      userId: account.userId,
      productId: pack.id,
      amountCents: pack.priceCents,
      description: `${pack.name} pack — one-time purchase`,
      // PayPal appends `?token=<orderId>&PayerID=…` to this URL, so the client
      // reads the order id from the query string after approval.
      returnUrl: `${origin}/?checkout=success`,
      cancelUrl: `${origin}/?checkout=cancelled`,
    });
    return jsonResponse({
      orderId: order.orderId,
      approveUrl: order.approveUrl,
      productId: pack.id,
      amountCents: pack.priceCents,
    });
  } catch (e) {
    return errorResponse(`Checkout failed: ${e instanceof Error ? e.message : String(e)}`, 502);
  }
}

export async function handleCaptureOrder(env: Env, request: Request): Promise<Response> {
  const account = requireAccount(request);
  if ('response' in account) return account.response;

  const body = (await request.json().catch(() => null)) as { orderId?: string } | null;
  const orderId = body?.orderId?.trim();
  if (!orderId || !/^[A-Za-z0-9-]{6,64}$/.test(orderId)) {
    return errorResponse('Invalid order id', 400);
  }

  try {
    const capture = await providerFor(env).captureOrder(orderId);
    if (capture.userId && capture.userId !== account.userId) {
      return errorResponse('This order belongs to another account', 403);
    }
    return await grantFromCapture(env, { ...capture, userId: account.userId });
  } catch (e) {
    return errorResponse(`Capture failed: ${e instanceof Error ? e.message : String(e)}`, 502);
  }
}

/** Start the flat monthly tier. PayPal owns the recurring billing; we only keep
 *  the period end that its webhooks report. */
export async function handleCreateSubscription(env: Env, request: Request): Promise<Response> {
  const account = requireAccount(request);
  if ('response' in account) return account.response;

  if (!env.PAYPAL_PLAN_ID) {
    return errorResponse(
      'The monthly plan is not configured on this deployment. See docs/operations/PAYPAL_SETUP.md.',
      503,
    );
  }
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    return errorResponse('PayPal is not configured on this deployment.', 503);
  }

  const origin = env.APP_URL || requestOrigin(request);
  try {
    const subscription = await providerFor(env).createSubscription({
      userId: account.userId,
      planId: env.PAYPAL_PLAN_ID,
      returnUrl: `${origin}/?checkout=success&plan=monthly`,
      cancelUrl: `${origin}/?checkout=cancelled`,
    });
    return jsonResponse({
      subscriptionId: subscription.subscriptionId,
      approveUrl: subscription.approveUrl,
      productId: STUDIO_MONTHLY.id,
      amountCents: STUDIO_MONTHLY.priceCents,
    });
  } catch (e) {
    return errorResponse(
      `Subscription checkout failed: ${e instanceof Error ? e.message : String(e)}`,
      502,
    );
  }
}

export async function handleEntitlementSummary(env: Env, request: Request): Promise<Response> {
  const account = requireAccount(request);
  if ('response' in account) return account.response;
  const access = await loadAccess(env.DB, account.userId);
  return jsonResponse(
    entitlementSummary(
      account.userId,
      access.entitlements,
      access.grants,
      Date.now(),
      access.subscriptions,
    ),
  );
}

async function recordWebhookEvent(env: Env, eventId: string, eventType: string, payload: string): Promise<boolean> {
  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO webhook_events
       (provider, event_id, event_type, payload, processed, created_at, processed_at)
     VALUES ('paypal', ?, ?, ?, 1, ?, ?)`,
  )
    .bind(eventId, eventType, payload, Date.now(), Date.now())
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function handlePayPalWebhook(env: Env, request: Request): Promise<Response> {
  if (request.method !== 'POST') return errorResponse('Method not allowed', 405);

  const payload = await request.text();
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  const provider = providerFor(env);
  const verification = await provider.verifyWebhook(payload, headers);
  if (!verification.valid) {
    console.error('PayPal webhook verification failed:', verification.error);
    return errorResponse('Invalid webhook signature', 400);
  }

  const event = provider.parseWebhookEvent(payload);
  if (!(await recordWebhookEvent(env, event.eventId, event.eventType, payload))) {
    return jsonResponse({ received: true, duplicate: true });
  }

  if (event.type === 'order.approved' && event.orderId) {
    // The buyer approved but our capture write may never have run (closed tab).
    // Capturing here is idempotent, so it is safe to race the browser.
    try {
      const capture = await provider.captureOrder(event.orderId);
      await grantFromCapture(env, capture);
    } catch (e) {
      console.error('Webhook capture failed:', e);
      return errorResponse('Capture failed', 502);
    }
  } else if (event.type === 'capture.completed' && event.orderId) {
    await grantFromCapture(env, {
      orderId: event.orderId,
      captureId: event.captureId ?? '',
      status: 'COMPLETED',
      amountCents: event.amountCents,
      currency: event.currency,
      userId: event.userId ?? '',
      productId: event.productId ?? '',
    });
  } else if (
    (event.type === 'subscription.activated' || event.type === 'subscription.cancelled') &&
    event.subscriptionId &&
    event.userId
  ) {
    await upsertSubscription(env.DB, {
      subscriptionId: event.subscriptionId,
      userId: event.userId,
      status: event.subscriptionStatus ?? (event.type === 'subscription.cancelled' ? 'CANCELLED' : 'ACTIVE'),
      currentPeriodEnd: event.periodEnd ?? Date.now(),
    });
  } else if (event.type === 'capture.refunded' && event.orderId) {
    await setOrderStatus(env.DB, event.orderId, 'refunded');
  } else if (event.type === 'capture.denied' && event.orderId) {
    await setOrderStatus(env.DB, event.orderId, 'revoked');
  }

  return jsonResponse({ received: true });
}
