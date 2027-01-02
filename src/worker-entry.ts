// Cloudflare Worker entry point for SmartCutAI.
//
// The app is a static, client-side build (dist/) served by the ASSETS binding;
// this Worker only adds the things a browser cannot do for itself:
//   • one-time PayPal checkout and the entitlement rows it writes
//   • the gated VIP model download (private R2, entitlement checked per token)
//   • the entitlement summary that unlocks the Automation tab
//
// Inference stays in the browser. There is no server-side inference endpoint, no
// upload bucket and no batch queue: those are deferred by design.

import type { ExecutionContext, ScheduledEvent } from '@cloudflare/workers-types';
import type { Env } from './worker/env.js';
import { errorResponse, preflight } from './worker/http.js';
import { accountIdFrom } from './worker/http.js';
import {
  handleCaptureOrder,
  handleCreateOrder,
  handleCreateSubscription,
  handleEntitlementSummary,
  handlePayPalWebhook,
} from './worker/billing-routes.js';
import { issueModelDownload, streamModelFile } from './worker/model-gate.js';
import { JSEP_WASM_PATH, serveRuntimeWasm } from './worker/runtime-assets.js';
import { pruneExpiredTokens } from './worker/entitlements-store.js';

const MODEL_ISSUE = /^\/api\/v1\/models\/([A-Za-z0-9_-]+)$/;
const MODEL_FILE = /^\/api\/v1\/models\/([A-Za-z0-9_-]+)\/file$/;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') return preflight();

    try {
      if (path === '/api/v1/health') {
        return Response.json({ status: 'ok', environment: env.APP_ENV, timestamp: Date.now() });
      }

      if (path === '/api/v1/entitlements/summary') {
        if (request.method !== 'GET') return errorResponse('Method not allowed', 405);
        return await handleEntitlementSummary(env, request);
      }

      if (path === '/api/v1/checkout/order') {
        if (request.method !== 'POST') return errorResponse('Method not allowed', 405);
        return await handleCreateOrder(env, request);
      }

      if (path === '/api/v1/checkout/subscription') {
        if (request.method !== 'POST') return errorResponse('Method not allowed', 405);
        return await handleCreateSubscription(env, request);
      }

      if (path === '/api/v1/checkout/capture') {
        if (request.method !== 'POST') return errorResponse('Method not allowed', 405);
        return await handleCaptureOrder(env, request);
      }

      if (path === '/api/webhooks/paypal') {
        return await handlePayPalWebhook(env, request);
      }

      const issue = MODEL_ISSUE.exec(path);
      if (issue) {
        if (request.method !== 'GET') return errorResponse('Method not allowed', 405);
        const userId = accountIdFrom(request);
        if (!userId) return errorResponse('Missing or invalid X-Account-Id header', 401);
        return await issueModelDownload(env, request, userId, issue[1]);
      }

      const file = MODEL_FILE.exec(path);
      if (file) {
        if (request.method !== 'GET') return errorResponse('Method not allowed', 405);
        const token = url.searchParams.get('token') ?? '';
        if (!/^[a-f0-9]{48}$/.test(token)) return errorResponse('Invalid download token', 403);
        return await streamModelFile(env, request, file[1], token, (task) => ctx.waitUntil(task));
      }

      // Too large for the static-asset cap, so it lives in R2. `run_worker_first`
      // in wrangler.toml sends this path here instead of to the SPA fallback.
      if (path === JSEP_WASM_PATH) return await serveRuntimeWasm(env, request);

      if (path.startsWith('/api/')) return errorResponse('Not found', 404);

      // Static app shell (and its `_headers` rules: COOP/COEP/CSP).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (await env.ASSETS.fetch(request as any)) as unknown as Response;
    } catch (e) {
      console.error('Unhandled worker error:', e);
      return errorResponse('Internal error', 500);
    }
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    if (event.cron === '0 3 * * *') {
      ctx.waitUntil(pruneExpiredTokens(env.DB, Date.now()));
    }
  },
};
