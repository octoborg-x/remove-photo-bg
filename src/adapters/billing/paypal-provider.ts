// PayPal Orders API (create → approve → capture) plus one billing plan for the
// flat monthly tier.
//
// A pack is bought once, so it uses Orders. Whether a purchase still grants
// access is tracked in our own D1 rows either way; PayPal only tells us that
// money moved. The monthly tier does need PayPal's own subscription engine,
// because recurring billing, retries and cancellation are PayPal's job.
//
// The exported pure helpers build and parse the wire payloads; the class only
// adds HTTP and the OAuth token cache. That keeps the money-shaped logic
// testable without network access.

import type {
  BillingProvider,
  CaptureResult,
  CreateOrderParams,
  CreateSubscriptionParams,
  NormalizedWebhookEvent,
  OrderResult,
  PayPalCapture,
  PayPalConfig,
  PayPalOrder,
  PayPalPurchaseUnit,
  PayPalSubscription,
  PayPalWebhookEvent,
  SubscriptionFacts,
  SubscriptionResult,
  WebhookVerificationResult,
} from './types.js';

export const PAYPAL_API_BASE = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  production: 'https://api-m.paypal.com',
} as const;

/** PayPal amounts are decimal strings with two places (`"4.99"`). */
export function centsToPayPalAmount(cents: number): string {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new Error(`Invalid amount in cents: ${cents}`);
  }
  return (cents / 100).toFixed(2);
}

/** `"4.99"` → 499. Rounds to the nearest cent so a stray fraction cannot
 *  silently grant a cheaper pack. */
export function paypalAmountToCents(value: string | number | undefined | null): number {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

/** `userId:productId` — the invoice id both the order and the capture carry, so
 *  a webhook that arrives without our request context can still be attributed. */
export function invoiceIdFor(userId: string, productId: string): string {
  return `${userId}:${productId}`;
}

export function parseInvoiceId(invoiceId: string | null | undefined): {
  userId: string | null;
  productId: string | null;
} {
  if (!invoiceId) return { userId: null, productId: null };
  const at = invoiceId.indexOf(':');
  if (at <= 0 || at === invoiceId.length - 1) return { userId: null, productId: null };
  return { userId: invoiceId.slice(0, at), productId: invoiceId.slice(at + 1) };
}

/** The `POST /v2/checkout/orders` body for one pack. */
export function orderRequestBody(params: CreateOrderParams): Record<string, unknown> {
  return {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: params.productId,
        custom_id: params.userId,
        invoice_id: invoiceIdFor(params.userId, params.productId),
        description: params.description.slice(0, 127),
        amount: {
          currency_code: 'USD',
          value: centsToPayPalAmount(params.amountCents),
        },
      },
    ],
    application_context: {
      brand_name: 'SmartCutAI',
      locale: 'en-US',
      shipping_preference: 'NO_SHIPPING',
      user_action: 'PAY_NOW',
      return_url: params.returnUrl,
      cancel_url: params.cancelUrl,
    },
  };
}

/** Pick the buyer-approval link out of a created order. */
export function approveUrlFromOrder(order: PayPalOrder): string | null {
  return order.links?.find((link) => link.rel === 'approve' || link.rel === 'payer-action')?.href ?? null;
}

export function orderResultFromResponse(order: PayPalOrder): OrderResult {
  const approveUrl = approveUrlFromOrder(order);
  if (!order.id) throw new Error('PayPal order response has no id');
  if (!approveUrl) throw new Error('PayPal order response has no approve link');
  return { orderId: order.id, approveUrl, status: order.status };
}

/** A captured order → the facts the entitlement row needs. */
export function captureResultFromResponse(order: PayPalOrder): CaptureResult {
  const unit = order.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  if (!order.id) throw new Error('PayPal capture response has no order id');
  if (!capture?.id) throw new Error('PayPal capture response has no capture id');
  if (capture.status !== 'COMPLETED' && order.status !== 'COMPLETED') {
    throw new Error(`PayPal order is not completed (order ${order.status}, capture ${capture.status})`);
  }
  const invoice = parseInvoiceId(capture.invoice_id ?? unit?.invoice_id);
  const userId = capture.custom_id || unit?.custom_id || invoice.userId || '';
  const productId = unit?.reference_id || invoice.productId || '';
  return {
    orderId: order.id,
    captureId: capture.id,
    status: capture.status,
    amountCents: paypalAmountToCents(capture.amount?.value ?? unit?.amount?.value),
    currency: capture.amount?.currency_code ?? unit?.amount?.currency_code ?? 'USD',
    userId,
    productId,
  };
}

/** A `PAYMENT.CAPTURE.*` webhook resource → the same shape as a capture. */
export function captureFromWebhookResource(resource: PayPalCapture): CaptureResult {
  const invoice = parseInvoiceId(resource.invoice_id);
  return {
    orderId: resource.supplementary_data?.related_ids?.order_id ?? '',
    captureId: resource.id,
    status: resource.status,
    amountCents: paypalAmountToCents(resource.amount?.value),
    currency: resource.amount?.currency_code ?? 'USD',
    userId: resource.custom_id || invoice.userId || '',
    productId: invoice.productId || '',
  };
}

/** The `POST /v1/billing/subscriptions` body for the monthly tier. */
export function subscriptionRequestBody(params: CreateSubscriptionParams): Record<string, unknown> {
  return {
    plan_id: params.planId,
    custom_id: params.userId,
    application_context: {
      brand_name: 'SmartCutAI',
      locale: 'en-US',
      shipping_preference: 'NO_SHIPPING',
      user_action: 'SUBSCRIBE_NOW',
      return_url: params.returnUrl,
      cancel_url: params.cancelUrl,
    },
  };
}

export function subscriptionResultFromResponse(subscription: PayPalSubscription): SubscriptionResult {
  if (!subscription.id) throw new Error('PayPal subscription response has no id');
  const approveUrl = subscription.links?.find(
    (link) => link.rel === 'approve' || link.rel === 'payer-action',
  )?.href;
  if (!approveUrl) throw new Error('PayPal subscription response has no approve link');
  return { subscriptionId: subscription.id, approveUrl, status: subscription.status };
}

/** A `BILLING.SUBSCRIPTION.*` resource → the row we keep. PayPal sends
 *  `next_billing_time` only while the subscription is due to renew, so a
 *  cancellation falls back to "now", which grants nothing. */
export function subscriptionFactsFromResource(
  resource: PayPalSubscription,
  now = Date.now(),
): SubscriptionFacts {
  const next = Date.parse(resource.billing_info?.next_billing_time ?? '');
  return {
    subscriptionId: resource.id ?? '',
    userId: resource.custom_id ?? '',
    status: resource.status ?? 'UNKNOWN',
    currentPeriodEnd: Number.isFinite(next) ? next : now,
  };
}

const EVENT_TYPES: Record<string, NormalizedWebhookEvent['type']> = {
  'CHECKOUT.ORDER.APPROVED': 'order.approved',
  'PAYMENT.CAPTURE.COMPLETED': 'capture.completed',
  'PAYMENT.CAPTURE.DENIED': 'capture.denied',
  'PAYMENT.CAPTURE.REFUNDED': 'capture.refunded',
  'BILLING.SUBSCRIPTION.ACTIVATED': 'subscription.activated',
  'BILLING.SUBSCRIPTION.UPDATED': 'subscription.activated',
  'BILLING.SUBSCRIPTION.CANCELLED': 'subscription.cancelled',
  'BILLING.SUBSCRIPTION.EXPIRED': 'subscription.cancelled',
  'BILLING.SUBSCRIPTION.SUSPENDED': 'subscription.cancelled',
};

/** Normalize a verified PayPal webhook. Unrelated event types become `ignored`
 *  instead of failing the endpoint: PayPal retries anything it gets a 4xx/5xx
 *  for, and an unsubscribed event is not an error. */
export function normalizeWebhookEvent(payload: string): NormalizedWebhookEvent {
  const event = JSON.parse(payload) as PayPalWebhookEvent;
  const type = EVENT_TYPES[event.event_type] ?? 'ignored';
  const resource = event.resource ?? {};
  const createdAt = Date.parse(event.create_time);

  if (type === 'capture.completed' || type === 'capture.denied' || type === 'capture.refunded') {
    const capture = captureFromWebhookResource(resource as unknown as PayPalCapture);
    return {
      provider: 'paypal',
      eventId: event.id,
      eventType: event.event_type,
      type,
      timestamp: Number.isFinite(createdAt) ? createdAt : Date.now(),
      orderId: capture.orderId || null,
      captureId: capture.captureId,
      userId: capture.userId || null,
      productId: capture.productId || null,
      amountCents: capture.amountCents,
      currency: capture.currency,
      subscriptionId: null,
      subscriptionStatus: null,
      periodEnd: null,
    };
  }

  if (type === 'subscription.activated' || type === 'subscription.cancelled') {
    const facts = subscriptionFactsFromResource(resource as unknown as PayPalSubscription);
    return {
      provider: 'paypal',
      eventId: event.id,
      eventType: event.event_type,
      type,
      timestamp: Number.isFinite(createdAt) ? createdAt : Date.now(),
      orderId: null,
      captureId: null,
      userId: facts.userId || null,
      productId: 'studio_monthly',
      amountCents: 0,
      currency: 'USD',
      subscriptionId: facts.subscriptionId || null,
      subscriptionStatus: facts.status,
      periodEnd: facts.currentPeriodEnd,
    };
  }

  const order = resource as unknown as PayPalOrder;
  const unit: PayPalPurchaseUnit | undefined = order.purchase_units?.[0];
  const invoice = parseInvoiceId(unit?.invoice_id);
  return {
    provider: 'paypal',
    eventId: event.id,
    eventType: event.event_type,
    type,
    timestamp: Number.isFinite(createdAt) ? createdAt : Date.now(),
    orderId: order.id ?? null,
    captureId: null,
    userId: unit?.custom_id || invoice.userId || null,
    productId: unit?.reference_id || invoice.productId || null,
    amountCents: paypalAmountToCents(unit?.amount?.value),
    currency: unit?.amount?.currency_code ?? 'USD',
    subscriptionId: null,
    subscriptionStatus: null,
    periodEnd: null,
  };
}

export class PayPalOrdersProvider implements BillingProvider {
  readonly name = 'paypal';
  private readonly config: PayPalConfig;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(config: PayPalConfig) {
    this.config = config;
  }

  private baseUrl(): string {
    return PAYPAL_API_BASE[this.config.environment] ?? PAYPAL_API_BASE.sandbox;
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt - 60_000) {
      return this.accessToken;
    }
    const auth = btoa(`${this.config.clientId}:${this.config.clientSecret}`);
    const response = await fetch(`${this.baseUrl()}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (!response.ok) {
      throw new Error(`PayPal auth failed: ${response.status} ${await response.text()}`);
    }
    const data = (await response.json()) as { access_token: string; expires_in: number };
    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + data.expires_in * 1000;
    return this.accessToken;
  }

  private async request<T>(
    endpoint: string,
    init: { method: string; body?: unknown; requestId?: string },
  ): Promise<T> {
    const token = await this.getAccessToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (init.requestId) headers['PayPal-Request-Id'] = init.requestId;
    const response = await fetch(`${this.baseUrl()}${endpoint}`, {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (!response.ok) {
      throw new Error(`PayPal API error ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as T;
  }

  async createOrder(params: CreateOrderParams): Promise<OrderResult> {
    const order = await this.request<PayPalOrder>('/v2/checkout/orders', {
      method: 'POST',
      body: orderRequestBody(params),
      // Retrying the same create (a double click, a flaky network) returns the
      // same order instead of opening a second one.
      requestId: `create-${params.userId}-${params.productId}-${params.amountCents}`,
    });
    return orderResultFromResponse(order);
  }

  async captureOrder(orderId: string): Promise<CaptureResult> {
    const order = await this.request<PayPalOrder>(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
      method: 'POST',
      body: {},
      // The capture id makes a repeat call idempotent: PayPal answers with the
      // original capture rather than charging twice.
      requestId: `capture-${orderId}`,
    });
    return captureResultFromResponse(order);
  }

  async createSubscription(params: CreateSubscriptionParams): Promise<SubscriptionResult> {
    const subscription = await this.request<PayPalSubscription>('/v1/billing/subscriptions', {
      method: 'POST',
      body: subscriptionRequestBody(params),
      // A double click must not open two subscriptions.
      requestId: `subscribe-${params.userId}-${params.planId}`,
    });
    return subscriptionResultFromResponse(subscription);
  }

  async verifyWebhook(payload: string, headers: Record<string, string>): Promise<WebhookVerificationResult> {
    try {
      const response = await fetch(`${this.baseUrl()}/v1/notifications/verify-webhook-signature`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await this.getAccessToken()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          auth_algo: headers['paypal-auth-algo'],
          cert_url: headers['paypal-cert-url'],
          transmission_id: headers['paypal-transmission-id'],
          transmission_sig: headers['paypal-transmission-sig'],
          transmission_time: headers['paypal-transmission-time'],
          webhook_id: this.config.webhookId,
          webhook_event: JSON.parse(payload),
        }),
      });
      const result = (await response.json()) as { verification_status?: string };
      if (result.verification_status === 'SUCCESS') {
        const event = JSON.parse(payload) as PayPalWebhookEvent;
        return { valid: true, eventId: event.id, eventType: event.event_type };
      }
      return { valid: false, error: `Verification failed: ${result.verification_status ?? 'unknown'}` };
    } catch (e) {
      return { valid: false, error: `Webhook verification error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  parseWebhookEvent(payload: string): NormalizedWebhookEvent {
    return normalizeWebhookEvent(payload);
  }
}
