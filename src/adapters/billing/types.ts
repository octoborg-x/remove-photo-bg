// Billing adapter interface — PayPal one-time orders and one subscription plan.
//
// A one-time purchase is created, approved in the PayPal popup, then captured by
// this server. The monthly tier is a PayPal subscription: PayPal bills it and
// tells us through webhooks when a period is paid. Validity/expiry is our own
// business logic either way (see domain/pricing/packs.ts and
// domain/entitlements/access.ts); PayPal only tells us that money moved.

export interface BillingProvider {
  readonly name: string;

  /** Create a PayPal order and return the URL the buyer must approve. */
  createOrder(params: CreateOrderParams): Promise<OrderResult>;

  /** Capture an approved order. Safe to call twice: PayPal's request id makes
   *  the second capture return the first one instead of charging again. */
  captureOrder(orderId: string): Promise<CaptureResult>;

  /** Create a subscription to the flat monthly plan and return its approve URL. */
  createSubscription(params: CreateSubscriptionParams): Promise<SubscriptionResult>;

  /** Verify a webhook's signature with PayPal. */
  verifyWebhook(payload: string, headers: Record<string, string>): Promise<WebhookVerificationResult>;

  /** Normalize a verified webhook payload. */
  parseWebhookEvent(payload: string): NormalizedWebhookEvent;
}

export interface CreateOrderParams {
  /** Our account id; travels as the order's `custom_id`. */
  userId: string;
  /** Pack id from the catalogue; travels as `reference_id`/`invoice_id`. */
  productId: string;
  amountCents: number;
  description: string;
  returnUrl: string;
  cancelUrl: string;
}

export interface OrderResult {
  orderId: string;
  approveUrl: string;
  status: string;
}

export interface CaptureResult {
  orderId: string;
  captureId: string;
  status: string;
  amountCents: number;
  currency: string;
  userId: string;
  productId: string;
}

export interface CreateSubscriptionParams {
  /** Our account id; travels as the subscription's `custom_id`. */
  userId: string;
  /** PayPal billing plan id (created once in the Dashboard). */
  planId: string;
  returnUrl: string;
  cancelUrl: string;
}

export interface SubscriptionResult {
  subscriptionId: string;
  approveUrl: string;
  status: string;
}

/** What a subscription webhook tells us about one account's billing period. */
export interface SubscriptionFacts {
  subscriptionId: string;
  userId: string;
  status: string;
  currentPeriodEnd: number;
}

export interface WebhookVerificationResult {
  valid: boolean;
  eventId?: string;
  eventType?: string;
  error?: string;
}

export type NormalizedEventType =
  | 'order.approved'
  | 'capture.completed'
  | 'capture.denied'
  | 'capture.refunded'
  | 'subscription.activated'
  | 'subscription.cancelled'
  | 'ignored';

export interface NormalizedWebhookEvent {
  provider: 'paypal';
  eventId: string;
  eventType: string;
  type: NormalizedEventType;
  timestamp: number;
  orderId: string | null;
  captureId: string | null;
  userId: string | null;
  productId: string | null;
  amountCents: number;
  currency: string;
  /** Set for subscription events. */
  subscriptionId: string | null;
  subscriptionStatus: string | null;
  periodEnd: number | null;
}

export interface PayPalConfig {
  clientId: string;
  clientSecret: string;
  environment: 'sandbox' | 'production';
  webhookId: string;
}

// PayPal wire types (only the fields this adapter reads).
export interface PayPalLink {
  rel: string;
  href: string;
  method?: string;
}

export interface PayPalMoney {
  currency_code: string;
  value: string;
}

export interface PayPalPurchaseUnit {
  reference_id?: string;
  custom_id?: string;
  invoice_id?: string;
  description?: string;
  amount?: PayPalMoney;
  payments?: { captures?: PayPalCapture[] };
}

export interface PayPalCapture {
  id: string;
  status: string;
  amount?: PayPalMoney;
  custom_id?: string;
  invoice_id?: string;
  supplementary_data?: { related_ids?: { order_id?: string } };
}

export interface PayPalOrder {
  id: string;
  status: string;
  links?: PayPalLink[];
  purchase_units?: PayPalPurchaseUnit[];
}

export interface PayPalSubscription {
  id: string;
  status: string;
  plan_id?: string;
  custom_id?: string;
  links?: PayPalLink[];
  billing_info?: { next_billing_time?: string };
}

export interface PayPalWebhookEvent {
  id: string;
  event_type: string;
  create_time: string;
  resource: Record<string, unknown>;
}
