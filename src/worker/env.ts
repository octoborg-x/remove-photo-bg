// Worker bindings and secrets. Everything here must be declared in
// wrangler.toml ([vars], [[d1_databases]], [[r2_buckets]], [assets]) or set with
// `wrangler secret put`; nothing else is available at runtime.

import type { D1Database, Fetcher, R2Bucket } from '@cloudflare/workers-types';

export interface Env {
  /** Built app shell (dist/), served for every non-API request. */
  ASSETS: Fetcher;
  /** Private R2 bucket holding the VIP ONNX packs. Never public: the Worker is
   *  the only reader, so the entitlement check cannot be bypassed by URL. */
  MODEL_ASSETS: R2Bucket;
  /** Entitlements, model grants and download tokens. */
  DB: D1Database;

  APP_ENV: string;
  /** Public origin used for PayPal return/cancel URLs. Falls back to the
   *  request origin when unset (preview deployments). */
  APP_URL?: string;

  PAYPAL_CLIENT_ID: string;
  PAYPAL_CLIENT_SECRET: string;
  PAYPAL_ENVIRONMENT: string;
  PAYPAL_WEBHOOK_ID: string;
  /** Billing plan id for the flat monthly tier (PayPal Dashboard → Subscriptions). */
  PAYPAL_PLAN_ID?: string;
}
