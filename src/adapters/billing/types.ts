// Billing Provider Adapter Interface
// PayPal implementation for Morocco-supported payments

export interface BillingProvider {
  readonly name: string;
  
  // Create a checkout session for subscription or one-time payment
  createCheckoutSession(params: CreateCheckoutParams): Promise<CheckoutSessionResult>;
  
  // Verify webhook signature
  verifyWebhook(payload: string, headers: Record<string, string>): Promise<WebhookVerificationResult>;
  
  // Parse webhook event into normalized format
  parseWebhookEvent(payload: string): Promise<NormalizedWebhookEvent>;
  
  // Get subscription/entitlement status
  getEntitlement(customerId: string): Promise<EntitlementStatus>;
  
  // Cancel subscription
  cancelSubscription(subscriptionId: string): Promise<void>;
  
  // Create billing portal session
  createPortalSession(customerId: string, returnUrl: string): Promise<string>;
}

export interface CreateCheckoutParams {
  userId: string;
  email: string;
  planId: string; // 'vip_monthly', 'vip_yearly', etc.
  successUrl: string;
  cancelUrl: string;
  metadata?: Record<string, string>;
}

export interface CheckoutSessionResult {
  sessionId: string;
  url: string;
  expiresAt: number;
}

export interface WebhookVerificationResult {
  valid: boolean;
  eventId?: string;
  eventType?: string;
  error?: string;
}

export interface NormalizedWebhookEvent {
  provider: string;
  eventId: string;
  eventType: string;
  timestamp: number;
  customerId: string;
  subscriptionId?: string;
  planId?: string;
  status: 'active' | 'canceled' | 'past_due' | 'trialing' | 'incomplete';
  metadata?: Record<string, string>;
}

export interface EntitlementStatus {
  customerId: string;
  tier: 'free' | 'vip';
  planId?: string;
  status: 'active' | 'canceled' | 'past_due' | 'trialing' | 'incomplete';
  currentPeriodEnd?: number;
  cancelAtPeriodEnd?: boolean;
}

// PayPal-specific types
export interface PayPalConfig {
  clientId: string;
  clientSecret: string;
  environment: 'sandbox' | 'production';
  webhookId: string;
  planIds: {
    vip_monthly: string;
    vip_yearly: string;
  };
}

// Used for future one-time payment support
export interface PayPalOrder {
  id: string;
  status: string;
  links: Array<{ rel: string; href: string }>;
}

export interface PayPalSubscription {
  id: string;
  status: string;
  plan_id: string;
  links?: Array<{ rel: string; href: string; method?: string }>;
  billing_info: {
    next_billing_time: string;
    last_payment: { status: string; amount: { value: string; currency_code: string } };
  };
  subscriber: { email_address: string };
  custom_id?: string;
}

export interface PayPalWebhookEvent {
  id: string;
  event_type: string;
  create_time: string;
  resource_type: string;
  resource_version: string;
  resource: {
    id: string;
    status: string;
    plan_id: string;
    subscriber: { email_address: string };
    billing_info?: {
      next_billing_time: string;
      last_payment: { status: string };
    };
    custom_id?: string;
  };
}