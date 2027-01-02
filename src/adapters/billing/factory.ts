// Billing provider factory. PayPal is the only provider: it is the one a
// Morocco-based seller account can actually receive one-time payments with.

import type { BillingProvider, PayPalConfig } from './types.js';
import { PayPalOrdersProvider } from './paypal-provider.js';

export type ProviderType = 'paypal';

export interface BillingConfig {
  provider: ProviderType;
  paypal?: PayPalConfig;
}

export function createBillingProvider(config: BillingConfig): BillingProvider {
  if (config.provider !== 'paypal') {
    throw new Error(`Unknown billing provider: ${String(config.provider)}`);
  }
  if (!config.paypal) throw new Error('PayPal config required for the paypal provider');
  return new PayPalOrdersProvider(config.paypal);
}

/** Build the provider from Worker env bindings/secrets. */
export function getBillingConfigFromEnv(env: Record<string, string | undefined>): BillingConfig {
  return {
    provider: 'paypal',
    paypal: {
      clientId: env.PAYPAL_CLIENT_ID ?? '',
      clientSecret: env.PAYPAL_CLIENT_SECRET ?? '',
      environment: env.PAYPAL_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
      webhookId: env.PAYPAL_WEBHOOK_ID ?? '',
    },
  };
}
