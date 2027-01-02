// The one enforceable gate in a client-side product: the VIP ONNX bytes live in
// a private R2 bucket, and this Worker is the only reader.
//
//   GET /api/v1/models/:modelId          → entitlement check, then a token
//   GET /api/v1/models/:modelId/file?token=… → the bytes, Range-aware
//
// The token is single-use but is spent only once the object's final byte has
// been streamed, so a resume-friendly multi-Range download still works. A spent
// token cannot be reused; a fresh one needs the entitlement check again.

import type { VipModelPlan } from '../domain/models/vip-models.js';
import { vipModelById, vipModelR2Key } from '../domain/models/vip-models.js';
import { canDownloadModel, grantingEntitlement } from '../domain/entitlements/access.js';
import type { Env } from './env.js';
import { errorResponse, jsonResponse } from './http.js';
import {
  consumeDownloadToken,
  createDownloadToken,
  findDownloadToken,
  loadAccess,
  recordModelDownload,
} from './entitlements-store.js';
import { contentRangeHeader, coversFinalByte, parseByteRange } from './download-range.js';

function modelFileName(plan: VipModelPlan): string {
  const url = plan.url;
  return url.slice(url.lastIndexOf('/') + 1);
}

export async function issueModelDownload(
  env: Env,
  request: Request,
  userId: string,
  modelId: string,
): Promise<Response> {
  const plan = vipModelById(modelId);
  if (!plan) return errorResponse('Unknown model', 404);

  const now = Date.now();
  const access = await loadAccess(env.DB, userId);
  if (!canDownloadModel(access.entitlements, access.grants, modelId, now, access.subscriptions)) {
    return jsonResponse(
      {
        error: 'This model is part of a VIP pack.',
        code: 'entitlement_required',
        modelId,
      },
      402,
    );
  }

  const entitlement = grantingEntitlement(
    access.entitlements,
    access.grants,
    modelId,
    now,
    access.subscriptions,
  );
  const token = await createDownloadToken(env.DB, {
    userId,
    modelId,
    entitlementId: entitlement?.id ?? null,
    now,
  });

  const origin = new URL(request.url).origin;
  return jsonResponse({
    token: token.token,
    modelId,
    url: `${origin}/api/v1/models/${encodeURIComponent(modelId)}/file?token=${token.token}`,
    fileName: modelFileName(plan),
    sizeBytes: plan.weightsBytes,
    sha256: plan.sha256,
    expiresAt: token.expiresAt,
  });
}

export async function streamModelFile(
  env: Env,
  request: Request,
  modelId: string,
  tokenValue: string,
  waitUntil: (task: Promise<unknown>) => void,
): Promise<Response> {
  const plan = vipModelById(modelId);
  if (!plan) return errorResponse('Unknown model', 404);

  const token = await findDownloadToken(env.DB, tokenValue);
  const now = Date.now();
  if (!token || token.modelId !== modelId) return errorResponse('Invalid download token', 403);
  if (token.consumedAt !== null) return errorResponse('This download link was already used', 403);
  if (token.expiresAt <= now) return errorResponse('This download link has expired', 403);

  const key = vipModelR2Key(plan);
  const head = await env.MODEL_ASSETS.head(key);
  if (!head) return errorResponse('Model asset is not available', 404);

  const size = head.size;
  const range = parseByteRange(request.headers.get('range'), size);
  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: {
        'Content-Range': `bytes */${size}`,
        'Cache-Control': 'no-store',
        'Accept-Ranges': 'bytes',
      },
    });
  }

  const object = range
    ? await env.MODEL_ASSETS.get(key, { range: { offset: range.start, length: range.end - range.start + 1 } })
    : await env.MODEL_ASSETS.get(key);
  if (!object || !('body' in object) || !object.body) {
    return errorResponse('Model asset is not available', 404);
  }

  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${modelFileName(plan)}"`,
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    'Content-Length': String(range ? range.end - range.start + 1 : size),
    'X-Model-Sha256': plan.sha256,
  });
  if (range) headers.set('Content-Range', contentRangeHeader(range, size));

  let body: ReadableStream = object.body as unknown as ReadableStream;
  if (coversFinalByte(range, size)) {
    const tokenUsed = tokenValue;
    const entitlementId = token.entitlementId;
    const userId = token.userId;
    body = body.pipeThrough(
      new TransformStream({
        flush() {
          waitUntil(
            (async () => {
              const finishedAt = Date.now();
              await consumeDownloadToken(env.DB, tokenUsed, finishedAt);
              await recordModelDownload(env.DB, {
                userId,
                modelId,
                entitlementId,
                now: finishedAt,
              });
            })(),
          );
        },
      }),
    );
  }

  return new Response(body, { status: range ? 206 : 200, headers });
}
