// PayPal Billing Provider Implementation
// Uses PayPal Subscriptions API for recurring VIP access

import type {
  BillingProvider,
  CreateCheckoutParams,
  CheckoutSessionResult,
  WebhookVerificationResult,
  NormalizedWebhookEvent,
  EntitlementStatus,
  PayPalConfig,
  PayPalOrder,
  PayPalSubscription,
  PayPalWebhookEvent,
} from './types.js';

const PAYPAL_API_BASE = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  production: 'https://api-m.paypal.com',
};

export class PayPalBillingProvider implements BillingProvider {
  readonly name = 'paypal';
  private config: PayPalConfig;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor(config: PayPalConfig) {
    this.config = config;
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt - 60000) {
      return this.accessToken;
    }

    const auth = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64');
    const baseUrl = PAYPAL_API_BASE[this.config.environment];
    
    const response = await fetch(`${baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`PayPal auth failed: ${response.status} ${error}`);
    }

    const data = await response.json() as { access_token: string; expires_in: number };
    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + data.expires_in * 1000;
    
    return this.accessToken!;
  }

  private async paypalRequest<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const token = await this.getAccessToken();
    const baseUrl = PAYPAL_API_BASE[this.config.environment];
    
    const response = await fetch(`${baseUrl}${endpoint}`, {
      ...options,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`PayPal API error ${response.status}: ${error}`);
    }

    return response.json() as Promise<T>;
  }

  // Create a subscription checkout session
  async createCheckoutSession(params: CreateCheckoutParams): Promise<CheckoutSessionResult> {
    const planId = this.config.planIds[params.planId as keyof typeof this.config.planIds];
    if (!planId) {
      throw new Error(`Unknown plan: ${params.planId}`);
    }

    // Create subscription
    const subscription = await this.paypalRequest<PayPalSubscription>('/v1/billing/subscriptions', {
      method: 'POST',
      body: JSON.stringify({
        plan_id: planId,
        application_context: {
          brand_name: 'SmartCut Background Remover',
          locale: 'en-US',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'SUBSCRIBE',
          return_url: params.successUrl,
          cancel_url: params.cancelUrl,
        },
        subscriber: {
          email_address: params.email,
        },
        custom_id: params.userId, // Link to our user ID
      }),
    });

    // Find approve link
    const approveLink = subscription.links?.find(l => l.rel === 'approve');
    if (!approveLink) {
      throw new Error('No approve link in PayPal subscription response');
    }

    return {
      sessionId: subscription.id,
      url: approveLink.href,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000, // 24 hours
    };
  }

  // Verify webhook signature using PayPal's verification endpoint
  async verifyWebhook(payload: string, headers: Record<string, string>): Promise<WebhookVerificationResult> {
    try {
      const baseUrl = PAYPAL_API_BASE[this.config.environment];
      
      // PayPal webhook verification requires the raw payload and specific headers
      const verificationData = {
        auth_algo: headers['paypal-auth-algo'],
        cert_url: headers['paypal-cert-url'],
        transmission_id: headers['paypal-transmission-id'],
        transmission_sig: headers['paypal-transmission-sig'],
        transmission_time: headers['paypal-transmission-time'],
        webhook_id: this.config.webhookId,
        webhook_event: JSON.parse(payload),
      };

      const response = await fetch(`${baseUrl}/v1/notifications/verify-webhook-signature`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${await this.getAccessToken()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(verificationData),
      });

      const result = await response.json() as { verification_status: string };
      
      if (result.verification_status === 'SUCCESS') {
        const event = JSON.parse(payload) as PayPalWebhookEvent;
        return {
          valid: true,
          eventId: event.id,
          eventType: event.event_type,
        };
      }

      return { valid: false, error: `Verification failed: ${result.verification_status}` };
    } catch (e) {
      return { valid: false, error: `Webhook verification error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  // Parse PayPal webhook into normalized format
  async parseWebhookEvent(payload: string): Promise<NormalizedWebhookEvent> {
    const event = JSON.parse(payload) as PayPalWebhookEvent;
    const resource = event.resource;
    
    // Map PayPal status to our normalized status
    const statusMap: Record<string, NormalizedWebhookEvent['status']> = {
      'ACTIVE': 'active',
      'CANCELLED': 'canceled',
      'EXPIRED': 'canceled',
      'PAST_DUE': 'past_due',
      'APPROVAL_PENDING': 'incomplete',
      'APPROVED': 'active',
    };

    const planId = resource.plan_id;
    let normalizedPlanId = 'unknown';
    if (planId === this.config.planIds.vip_monthly) normalizedPlanId = 'vip_monthly';
    else if (planId === this.config.planIds.vip_yearly) normalizedPlanId = 'vip_yearly';

    return {
      provider: 'paypal',
      eventId: event.id,
      eventType: event.event_type,
      timestamp: new Date(event.create_time).getTime(),
      customerId: resource.subscriber?.email_address || '',
      subscriptionId: resource.id,
      planId: normalizedPlanId,
      status: statusMap[resource.status] || 'incomplete',
      metadata: {
        custom_id: resource.custom_id || '', // Our userId
      },
    };
  }

  // Get current entitlement status for a customer
  async getEntitlement(customerId: string): Promise<EntitlementStatus> {
    // In PayPal, we'd typically look up subscriptions by custom_id (our userId)
    // For now, return free tier - actual implementation would query PayPal
    // This is called from the Worker to check current status
    return {
      customerId,
      tier: 'free',
      status: 'incomplete',
    };
  }

  // Cancel a subscription
  async cancelSubscription(subscriptionId: string): Promise<void> {
    await this.paypalRequest(`/v1/billing/subscriptions/${subscriptionId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'User requested cancellation' }),
    });
  }

  // Create billing portal session (PayPal uses subscription management page)
  async createPortalSession(customerId: string, returnUrl: string): Promise<string> {
    // PayPal doesn't have a hosted portal like Stripe
    // Redirect to PayPal subscription management
    return `https://www.${this.config.environment === 'sandbox' ? 'sandbox.' : ''}paypal.com/billing/subscriptions/manage?return_url=${encodeURIComponent(returnUrl)}`;
  }
}

// Factory function
export function createPayPalProvider(config: PayPalConfig): PayPalBillingProvider {
  return new PayPalBillingProvider(config);
}