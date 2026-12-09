// Cloudflare Worker Entry Point
// Handles API routes for entitlement, batch jobs, uploads, model manifest, and billing

import type { D1Database, R2Bucket, Queue, ExecutionContext, ScheduledEvent, MessageBatch, Fetcher } from '@cloudflare/workers-types';
import { createBillingProvider, type NormalizedWebhookEvent } from './adapters/billing/index.js';

// Environment bindings
export interface Env {
  ASSETS: Fetcher;
  MODEL_ASSETS: R2Bucket;
  USER_UPLOADS: R2Bucket;
  USER_RESULTS: R2Bucket;
  DB: D1Database;
  BATCH_QUEUE: Queue;
  MODEL_MANIFEST_URL: string;
  MODEL_ASSETS_PUBLIC_URL: string;
  WASM_ASSETS_PUBLIC_URL: string;
  R2_PUBLIC_DOMAIN: string;
  APP_ENV: string;
  // PayPal secrets (set via wrangler secret put)
  PAYPAL_CLIENT_ID: string;
  PAYPAL_CLIENT_SECRET: string;
  PAYPAL_ENVIRONMENT: string;
  PAYPAL_WEBHOOK_ID: string;
  PAYPAL_PLAN_VIP_MONTHLY: string;
  PAYPAL_PLAN_VIP_YEARLY: string;
  // App URL for redirects
  APP_URL: string;
}

// CORS headers
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key',
  'Access-Control-Max-Age': '86400',
};

// Helper: JSON response with CORS
function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

// Helper: Error response
function errorResponse(message: string, status = 400, details?: unknown): Response {
  return jsonResponse({ error: message, details }, status);
}

// Helper: Validate environment
function validateEnv(env: Env): void {
  const required = ['DB', 'MODEL_ASSETS', 'USER_UPLOADS', 'USER_RESULTS', 'BATCH_QUEUE'];
  for (const key of required) {
    if (!env[key as keyof Env]) {
      throw new Error(`Missing binding: ${key}`);
    }
  }
}

// ============================================================
// MODEL MANIFEST - Serve from R2 or static
// ============================================================
async function handleModelManifest(env: Env): Promise<Response> {
  try {
    // Try to fetch from R2 first (for large manifests or versioned)
    const manifestObj = await env.MODEL_ASSETS.get('models-manifest.json');
    if (manifestObj) {
      // Convert R2 object to text then create new response
      const text = await manifestObj.text();
      return new Response(text, {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=3600',
          ...corsHeaders,
        },
      });
    }

    // Fallback to static asset (built into worker)
    const res = await env.ASSETS.fetch('https://dummy/models-manifest.json');
    if (res.ok) {
      const text = await res.text();
      return new Response(text, {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=3600',
          ...corsHeaders,
        },
      });
    }

    return errorResponse('Model manifest not found', 404);
  } catch (e) {
    return errorResponse(`Manifest error: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
}

// ============================================================
// MODEL ASSETS - Redirect to R2 public domain
// ============================================================
async function handleModelAsset(env: Env, path: string): Promise<Response> {
  // Redirect to R2 custom domain for large assets
  const publicUrl = `${env.MODEL_ASSETS_PUBLIC_URL}/${path}`;
  return Response.redirect(publicUrl, 302);
}

// ============================================================
// WASM ASSETS - Redirect to R2 public domain
// ============================================================
async function handleWasmAsset(env: Env, path: string): Promise<Response> {
  const publicUrl = `${env.WASM_ASSETS_PUBLIC_URL}/${path}`;
  return Response.redirect(publicUrl, 302);
}

// ============================================================
// ENTITLEMENT - Check user's tier and quotas
// ============================================================
async function handleEntitlement(env: Env, request: Request): Promise<Response> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return errorResponse('Unauthorized: Missing or invalid token', 401);
  }

  const token = authHeader.slice(7);
  
  try {
    // In production: validate JWT/session with auth provider
    // For now, decode simple token format: userId:tier:exp
    const [userId, tier, exp] = token.split(':');
    const expiresAt = parseInt(exp, 10);
    
    if (!userId || !tier || isNaN(expiresAt) || Date.now() > expiresAt) {
      return errorResponse('Invalid or expired token', 401);
    }

    // Check quotas from DB
    const quotaStmt = env.DB.prepare(`
      SELECT used_count, max_count, reset_at 
      FROM user_quotas 
      WHERE user_id = ? AND period = 'daily'
    `);
    const quota = await quotaStmt.bind(userId).first<{ used_count: number; max_count: number; reset_at: number }>();

    const dailyLimit = tier === 'vip' ? 50 : 5;
    const used = quota?.used_count || 0;
    const remaining = Math.max(0, dailyLimit - used);

    return jsonResponse({
      userId,
      tier,
      dailyLimit,
      used,
      remaining,
      canProcess: remaining > 0,
      resetAt: quota?.reset_at || Date.now() + 86400000,
    });
  } catch (e) {
    return errorResponse(`Entitlement check failed: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
}

// ============================================================
// BATCH JOBS - Create and manage batch processing jobs
// ============================================================
async function handleBatchJobs(env: Env, request: Request): Promise<Response> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return errorResponse('Unauthorized', 401);
  }

  const idempotencyKey = request.headers.get('Idempotency-Key');
  if (!idempotencyKey && request.method === 'POST') {
    return errorResponse('Idempotency-Key required for batch job creation', 400);
  }

  try {
    if (request.method === 'POST') {
      return await createBatchJob(env, request, idempotencyKey!);
    } else if (request.method === 'GET') {
      return await listBatchJobs(env, request);
    }
    return errorResponse('Method not allowed', 405);
  } catch (e) {
    return errorResponse(`Batch job error: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
}

interface BatchJobData {
  jobId: string;
  userId: string;
  images: Array<{ uploadKey: string; filename: string }>;
  modelId: string;
  presetId?: string;
}

interface CreateBatchJobBody {
  images: Array<{ uploadKey: string; filename: string }>;
  modelId: string;
  presetId?: string;
}

async function createBatchJob(env: Env, request: Request, idempotencyKey: string): Promise<Response> {
  const body = await request.json() as CreateBatchJobBody;

  // Validate
  if (!body.images?.length || body.images.length > 50) {
    return errorResponse('Batch must have 1-50 images', 400);
  }

  const token = request.headers.get('Authorization')!.slice(7);
  const [userId] = token.split(':');

  // Check idempotency
  const existing = await env.DB.prepare(
    'SELECT * FROM batch_jobs WHERE user_id = ? AND idempotency_key = ?'
  ).bind(userId, idempotencyKey).first();

  if (existing) {
    return jsonResponse(existing, 200); // Return existing job
  }

  // Create job
  const jobId = crypto.randomUUID();
  const now = Date.now();

  await env.DB.prepare(`
    INSERT INTO batch_jobs (id, user_id, idempotency_key, status, total_images, created_at, updated_at)
    VALUES (?, ?, ?, 'queued', ?, ?, ?)
  `).bind(jobId, userId, idempotencyKey, body.images.length, now, now).run();

  // Queue for processing
  await env.BATCH_QUEUE.send({
    jobId,
    userId,
    images: body.images,
    modelId: body.modelId,
    presetId: body.presetId,
  });

  // Record usage
  await env.DB.prepare(`
    INSERT INTO usage_ledger (idempotency_key, user_id, job_id, image_count, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).bind(idempotencyKey, userId, jobId, body.images.length, now).run();

  const job = {
    id: jobId,
    userId,
    status: 'queued',
    totalImages: body.images.length,
    completedImages: 0,
    failedImages: 0,
    createdAt: now,
    updatedAt: now,
  };

  return jsonResponse(job, 201);
}

async function listBatchJobs(env: Env, request: Request): Promise<Response> {
  const token = request.headers.get('Authorization')!.slice(7);
  const [userId] = token.split(':');

  const url = new URL(request.url);
  const limit = Math.min(parseInt(url.searchParams.get('limit') || '20', 10), 100);
  const cursor = url.searchParams.get('cursor');

  let query = 'SELECT * FROM batch_jobs WHERE user_id = ?';
  const params: (string | number)[] = [userId];

  if (cursor) {
    query += ' AND created_at < ?';
    params.push(parseInt(cursor, 10));
  }

  query += ' ORDER BY created_at DESC LIMIT ?';
  params.push(limit + 1); // +1 to check if more

  const jobs = await env.DB.prepare(query).bind(...params).all();

  const hasMore = jobs.results.length > limit;
  const items = hasMore ? jobs.results.slice(0, -1) : jobs.results;
  const nextCursor = hasMore ? items[items.length - 1].created_at : null;

  return jsonResponse({ items, nextCursor, hasMore });
}

// ============================================================
// UPLOADS - Handle direct upload to Worker, then store in R2
// ============================================================
async function handleUploads(env: Env, request: Request): Promise<Response> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return errorResponse('Unauthorized', 401);
  }

  if (request.method !== 'POST') {
    return errorResponse('Method not allowed', 405);
  }

  const token = authHeader.slice(7);
  const [userId] = token.split(':');

  // Parse multipart form data
  const formData = await request.formData();
  const file = formData.get('file') as File | null;

  if (!file) {
    return errorResponse('No file provided', 400);
  }

  // Validate
  const maxSize = 50 * 1024 * 1024; // 50 MB
  if (file.size > maxSize) {
    return errorResponse('File too large (max 50 MB)', 400);
  }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
  if (!allowedTypes.includes(file.type)) {
    return errorResponse('Unsupported file type', 400);
  }

  // Generate unique key
  const ext = file.name.split('.').pop() || 'bin';
  const key = `uploads/${userId}/${crypto.randomUUID()}.${ext}`;

  // Store in R2
  const arrayBuffer = await file.arrayBuffer();
  await env.USER_UPLOADS.put(key, arrayBuffer, {
    httpMetadata: { contentType: file.type },
    customMetadata: { userId, originalName: file.name },
  });

  // Record in DB
  await env.DB.prepare(`
    INSERT INTO uploads (user_id, r2_key, filename, content_type, size_bytes, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(userId, key, file.name, file.type, file.size, Date.now()).run();

  return jsonResponse({
    uploadKey: key,
    filename: file.name,
    size: file.size,
    contentType: file.type,
  });
}

// ============================================================
// EXPORTS - Generate signed URLs for result downloads
// ============================================================
async function handleExports(env: Env, request: Request): Promise<Response> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return errorResponse('Unauthorized', 401);
  }

  if (request.method !== 'POST') {
    return errorResponse('Method not allowed', 405);
  }

  const token = authHeader.slice(7);
  const [userId] = token.split(':');

  const url = new URL(request.url);
  const exportId = url.pathname.split('/').pop();

  // Verify ownership
  const result = await env.DB.prepare(`
    SELECT r2_key FROM export_results WHERE id = ? AND user_id = ?
  `).bind(exportId, userId).first<{ r2_key: string }>();

  if (!result) {
    return errorResponse('Export not found', 404);
  }

  // For now, return the R2 public URL (requires custom domain with public access)
  // In production, use Worker to generate signed URL via R2 S3 API
  const publicUrl = `${env.R2_PUBLIC_DOMAIN}/${result.r2_key}`;

  return jsonResponse({ signedUrl: publicUrl, expiresAt: Date.now() + 3600000 });
}

// ============================================================
// HEALTH CHECK
// ============================================================
async function handleHealth(): Promise<Response> {
  return jsonResponse({ status: 'ok', timestamp: Date.now() });
}

// ============================================================
// BILLING: Checkout Session
// ============================================================
async function handleCheckoutSession(env: Env, request: Request): Promise<Response> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return errorResponse('Unauthorized', 401);
  }

  if (request.method !== 'POST') {
    return errorResponse('Method not allowed', 405);
  }

  const token = authHeader.slice(7);
  const [userId] = token.split(':');

  // Get user email from DB
  const user = await env.DB.prepare(
    'SELECT email FROM users WHERE id = ?'
  ).bind(userId).first<{ email: string }>();

  if (!user?.email) {
    return errorResponse('User not found', 404);
  }

  const body = await request.json() as { planId: string };
  const { planId } = body;

  if (!['vip_monthly', 'vip_yearly'].includes(planId)) {
    return errorResponse('Invalid plan', 400);
  }

  try {
    const provider = createBillingProvider({
      provider: 'paypal',
      paypal: {
        clientId: env.PAYPAL_CLIENT_ID,
        clientSecret: env.PAYPAL_CLIENT_SECRET,
        environment: env.PAYPAL_ENVIRONMENT as 'sandbox' | 'production',
        webhookId: env.PAYPAL_WEBHOOK_ID,
        planIds: {
          vip_monthly: env.PAYPAL_PLAN_VIP_MONTHLY,
          vip_yearly: env.PAYPAL_PLAN_VIP_YEARLY,
        },
      },
    });

    const baseUrl = env.APP_URL;
    const session = await provider.createCheckoutSession({
      userId,
      email: user.email,
      planId,
      successUrl: `${baseUrl}/billing/success?session_id={session_id}`,
      cancelUrl: `${baseUrl}/billing/cancel`,
      metadata: { userId },
    });

    return jsonResponse({
      sessionId: session.sessionId,
      url: session.url,
    });
  } catch (e) {
    return errorResponse(`Checkout failed: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
}

// ============================================================
// BILLING: PayPal Webhook Handler
// ============================================================
async function handlePayPalWebhook(env: Env, request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return errorResponse('Method not allowed', 405);
  }

  try {
    const payload = await request.text();
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => { headers[key] = value; });

    const provider = createBillingProvider({
      provider: 'paypal',
      paypal: {
        clientId: env.PAYPAL_CLIENT_ID,
        clientSecret: env.PAYPAL_CLIENT_SECRET,
        environment: env.PAYPAL_ENVIRONMENT as 'sandbox' | 'production',
        webhookId: env.PAYPAL_WEBHOOK_ID,
        planIds: {
          vip_monthly: env.PAYPAL_PLAN_VIP_MONTHLY,
          vip_yearly: env.PAYPAL_PLAN_VIP_YEARLY,
        },
      },
    });

    // Verify signature
    const verification = await provider.verifyWebhook(payload, headers);
    if (!verification.valid) {
      console.error('PayPal webhook verification failed:', verification.error);
      return errorResponse('Invalid webhook signature', 400);
    }

    // Parse event
    const event = await provider.parseWebhookEvent(payload);

    // Check idempotency
    const existing = await env.DB.prepare(
      'SELECT 1 FROM webhook_events WHERE provider = ? AND event_id = ?'
    ).bind('paypal', event.eventId).first();

    if (existing) {
      return jsonResponse({ received: true, duplicate: true });
    }

    // Record webhook event
    await env.DB.prepare(`
      INSERT INTO webhook_events (provider, event_id, event_type, payload, processed, created_at, processed_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).bind('paypal', event.eventId, event.eventType, payload, Date.now(), Date.now()).run();

    // Handle subscription events
    if (event.subscriptionId && event.customerId) {
      await handleSubscriptionEvent(env, event);
    }

    return jsonResponse({ received: true });
  } catch (e) {
    console.error('Webhook error:', e);
    return errorResponse(`Webhook processing failed: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
}

async function handleSubscriptionEvent(env: Env, event: NormalizedWebhookEvent): Promise<void> {
  const userId = event.metadata?.custom_id;
  if (!userId) return;

  const isActive = event.status === 'active';
  const tier = isActive ? 'vip' : 'free';

  // Upsert user
  await env.DB.prepare(`
    INSERT INTO users (id, email, tier, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET tier = ?, updated_at = ?
  `).bind(userId, event.customerId, tier, Date.now(), Date.now(), tier, Date.now()).run();

  // Update quota based on tier
  const dailyLimit = tier === 'vip' ? 50 : 5;
  await env.DB.prepare(`
    INSERT INTO user_quotas (user_id, period, used_count, max_count, reset_at, created_at, updated_at)
    VALUES (?, 'daily', 0, ?, ?, ?, ?)
    ON CONFLICT(user_id, period) DO UPDATE SET max_count = ?, updated_at = ?
  `).bind(
    userId,
    dailyLimit,
    Date.now() + 86400000,
    Date.now(),
    Date.now(),
    dailyLimit,
    Date.now()
  ).run();

  // Record usage ledger for subscription changes
  await env.DB.prepare(`
    INSERT INTO usage_ledger (idempotency_key, user_id, operation, image_count, credits_used, metadata, created_at)
    VALUES (?, ?, ?, 0, 0, ?, ?)
  `).bind(
    `sub_${event.eventId}`,
    userId,
    'subscription_change',
    JSON.stringify({ eventId: event.eventId, status: event.status, planId: event.planId }),
    Date.now()
  ).run();
}

// ============================================================
// BILLING: Customer Portal
// ============================================================
async function handleBillingPortal(env: Env, request: Request): Promise<Response> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return errorResponse('Unauthorized', 401);
  }

  if (request.method !== 'POST') {
    return errorResponse('Method not allowed', 405);
  }

  const token = authHeader.slice(7);
  const [userId] = token.split(':');

  try {
    const provider = createBillingProvider({
      provider: 'paypal',
      paypal: {
        clientId: env.PAYPAL_CLIENT_ID,
        clientSecret: env.PAYPAL_CLIENT_SECRET,
        environment: env.PAYPAL_ENVIRONMENT as 'sandbox' | 'production',
        webhookId: env.PAYPAL_WEBHOOK_ID,
        planIds: {
          vip_monthly: env.PAYPAL_PLAN_VIP_MONTHLY,
          vip_yearly: env.PAYPAL_PLAN_VIP_YEARLY,
        },
      },
    });

    const portalUrl = await provider.createPortalSession(userId, env.APP_URL);
    
    return jsonResponse({ url: portalUrl });
  } catch (e) {
    return errorResponse(`Portal failed: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
}

// ============================================================
// MAIN FETCH HANDLER
// ============================================================
export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    validateEnv(env);

    const url = new URL(request.url);
    const path = url.pathname;

    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // Route matching
    if (path === '/api/v1/health') {
      return handleHealth();
    }

    if (path === '/api/v1/entitlement') {
      return handleEntitlement(env, request);
    }

    if (path === '/api/v1/batch-jobs') {
      return handleBatchJobs(env, request);
    }

    if (path === '/api/v1/uploads') {
      return handleUploads(env, request);
    }

    if (path.startsWith('/api/v1/exports/') && path.endsWith('/signed-url')) {
      return handleExports(env, request);
    }

    if (path === '/models-manifest.json') {
      return handleModelManifest(env);
    }

    if (path.startsWith('/models/')) {
      return handleModelAsset(env, path.slice(1));
    }

    if (path.startsWith('/wasm/')) {
      return handleWasmAsset(env, path.slice(1));
    }

    // Billing routes
    if (path === '/api/v1/checkout/session') {
      return handleCheckoutSession(env, request);
    }

    if (path === '/api/webhooks/paypal') {
      return handlePayPalWebhook(env, request);
    }

    if (path === '/api/v1/billing/portal') {
      return handleBillingPortal(env, request);
    }

    // Fall back to static assets
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return env.ASSETS.fetch(request as any) as unknown as Promise<Response>;
  },

  // Scheduled cleanup
  async scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (event.cron === '0 3 * * *') {
      await cleanupOldData(env);
    }
  },

  // Queue consumer for batch jobs
  async queue(batch: MessageBatch<BatchJobData>, env: Env, _ctx: ExecutionContext): Promise<void> {
    for (const message of batch.messages) {
      await processBatchJob(env, message.body);
    }
  },
};

async function processBatchJob(env: Env, jobData: {
  jobId: string;
  userId: string;
  images: Array<{ uploadKey: string; filename: string }>;
  modelId: string;
  presetId?: string;
}): Promise<void> {
  // Update job status to processing
  await env.DB.prepare(
    'UPDATE batch_jobs SET status = ?, updated_at = ? WHERE id = ?'
  ).bind('processing', Date.now(), jobData.jobId).run();

  // TODO: Implement actual batch processing
  // For each image:
  // 1. Fetch from USER_UPLOADS
  // 2. Run inference (call inference worker or external API)
  // 3. Store result in USER_RESULTS
  // 4. Update progress in DB
  
  console.log(`Processing batch job ${jobData.jobId} with ${jobData.images.length} images`);
}

async function cleanupOldData(env: Env): Promise<void> {
  const cutoff = Date.now() - 7 * 86400000; // 7 days ago

  // Clean up old uploads
  await env.DB.prepare(
    'DELETE FROM uploads WHERE created_at < ?'
  ).bind(cutoff).run();

  // Clean up completed/failed batch jobs older than 30 days
  const jobCutoff = Date.now() - 30 * 86400000;
  await env.DB.prepare(
    'DELETE FROM batch_jobs WHERE status IN (?, ?) AND updated_at < ?'
  ).bind('completed', 'failed', jobCutoff).run();

  console.log('Cleanup completed');
}