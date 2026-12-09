// Billing Provider Factory
// Creates the appropriate billing provider based on configuration

import type { BillingProvider, PayPalConfig } from './types.js';
import { PayPalBillingProvider } from './paypal-provider.js';

export type ProviderType = 'paypal';

export interface BillingConfig {
  provider: ProviderType;
  paypal?: PayPalConfig;
}

export function createBillingProvider(config: BillingConfig): BillingProvider {
  switch (config.provider) {
    case 'paypal': {
      if (!config.paypal) {
        throw new Error('PayPal config required for paypal provider');
      }
      return new PayPalBillingProvider(config.paypal);
    }
    default: {
      const _exhaustive: never = config.provider;
      throw new Error(`Unknown billing provider: ${_exhaustive}`);
    }
  }
}

// Default configuration from environment
export function getBillingConfigFromEnv(env: Record<string, string>): BillingConfig {
  return {
    provider: 'paypal',
    paypal: {
      clientId: env.PAYPAL_CLIENT_ID || '',
      clientSecret: env.PAYPAL_CLIENT_SECRET || '',
      environment: (env.PAYPAL_ENVIRONMENT as 'sandbox' | 'production') || 'sandbox',
      webhookId: env.PAYPAL_WEBHOOK_ID || '',
      planIds: {
        vip_monthly: env.PAYPAL_PLAN_VIP_MONTHLY || '',
        vip_yearly: env.PAYPAL_PLAN_VIP_YEARLY || '',
      },
    },
  };
}