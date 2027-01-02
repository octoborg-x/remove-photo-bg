// Small HTTP helpers shared by the Worker routes.
//
// The API is same-origin only (the app shell is served by this same Worker), so
// no CORS headers are sent: a wildcard `Access-Control-Allow-Origin` would let
// any site read another account's entitlement summary.

export function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // Entitlements and download tokens are per-account and must never be
      // stored by an intermediary.
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

export function errorResponse(message: string, status = 400, details?: unknown): Response {
  return jsonResponse({ error: message, details }, status);
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: { Allow: 'GET, POST, OPTIONS' } });
}

/** The account id the browser generates once per device. Real login is not
 *  implemented yet; see docs/operations/PAYPAL_SETUP.md for that limitation. */
export function accountIdFrom(request: Request): string | null {
  const header = request.headers.get('X-Account-Id') ?? '';
  const value = header.trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null;
}

export function requestOrigin(request: Request): string {
  return new URL(request.url).origin;
}
