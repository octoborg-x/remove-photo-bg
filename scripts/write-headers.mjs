// Generates dist/_headers with a restrictive CSP for the built site.
//
// Why a generator: the app is same-origin except when the model is served from a
// remote asset origin (VITE_ASSET_BASE, e.g. Hugging Face) or a Free account
// downloads a VIP pack from Hugging Face on demand. `connect-src` must allow
// those origins or the worker's model fetch is blocked. The asset origin is only
// known at build time; the VIP catalogue origins are fixed constants below.
//
// Everything else is self-hosted: app shell, WASM runtime, fonts. onnxruntime-web
// spawns its pthread workers and blob URL from the same origin, hence
// `worker-src 'self' blob:`.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, 'dist');
const TEMPLATE = resolve(ROOT, 'public', '_headers');

// Hugging Face hosts every VIP demo pack (src/domain/models/vip-models.ts) and
// redirects /resolve/ requests to a *.hf.co CDN. These stay in `connect-src`
// even without VITE_ASSET_BASE because the picker can start a download on any
// deployment.
export const VIP_MODEL_ORIGINS = [
  'https://huggingface.co',
  'https://*.huggingface.co',
  'https://*.hf.co',
];

// Origin(s) the browser may connect to. `VITE_ASSET_BASE` is a full URL prefix
// (e.g. https://huggingface.co/spaces/<owner>/<repo>/resolve/main/). Hugging Face
// redirects /resolve/ to a *.hf.co CDN, so allow both the origin and the CDN.
export function assetOrigins(assetBase) {
  if (!assetBase || !assetBase.trim() || assetBase.trim() === '/') return [];
  let origin;
  try {
    origin = new URL(assetBase).origin;
  } catch {
    console.warn(`write-headers: VITE_ASSET_BASE is not a URL, ignoring: ${assetBase}`);
    return [];
  }
  const origins = new Set([origin]);
  // Hugging Face redirects /resolve/ to a CDN on *.hf.co (and sometimes a
  // *.huggingface.co CDN host). Both must be reachable or the model fetch fails
  // the CSP after the redirect.
  if (origin === 'https://huggingface.co' || origin.endsWith('.huggingface.co')) {
    origins.add('https://*.huggingface.co');
    origins.add('https://*.hf.co');
  }
  return [...origins];
}

// Origin the browser may POST analytics events and quality reports to. Empty
// when analytics is not configured (VITE_ANALYTICS_ENDPOINT unset), so the CSP
// stays `connect-src 'self'` by default.
export function analyticsOrigins(endpoint) {
  if (!endpoint || !endpoint.trim()) return [];
  try {
    return [new URL(endpoint).origin];
  } catch {
    console.warn(`write-headers: VITE_ANALYTICS_ENDPOINT is not a URL, ignoring: ${endpoint}`);
    return [];
  }
}

// Cloudflare Web Analytics needs its script host in `script-src` and its RUM
// collector in `connect-src`. Only added when a beacon token is configured, so a
// deployment without Web Analytics keeps the strictest policy.
export const CF_WEB_ANALYTICS_SCRIPT_ORIGIN = 'https://static.cloudflareinsights.com';
export const CF_WEB_ANALYTICS_CONNECT_ORIGIN = 'https://cloudflareinsights.com';

export function webAnalyticsOrigins(beaconToken) {
  if (!beaconToken || !beaconToken.trim()) return { script: [], connect: [] };
  return {
    script: [CF_WEB_ANALYTICS_SCRIPT_ORIGIN],
    connect: [CF_WEB_ANALYTICS_CONNECT_ORIGIN],
  };
}

export function contentSecurityPolicy(assetBase, analyticsEndpoint = '', webAnalyticsToken = '') {
  const cf = webAnalyticsOrigins(webAnalyticsToken);
  const script = ["'self'", "'wasm-unsafe-eval'", ...cf.script].join(' ');
  const connect = [
    ...new Set([
      "'self'",
      ...VIP_MODEL_ORIGINS,
      ...assetOrigins(assetBase),
      ...analyticsOrigins(analyticsEndpoint),
      ...cf.connect,
    ]),
  ].join(' ');
  return [
    "default-src 'self'",
    // `'wasm-unsafe-eval'` (not `'unsafe-eval'`) lets onnxruntime-web compile its
    // WebAssembly module. Chromium blocks `WebAssembly.instantiate` under a bare
    // `script-src 'self'`; this keyword permits only WASM compilation, not JS
    // eval, so it is the minimal allowance. Supported in Chrome 97+, Firefox
    // 102+, Safari 16.4+.
    `script-src ${script}`,
    // Inline styles are set on elements by main.ts (e.g. hiding the download
    // link) and in index.html; no inline scripts are used, so script-src stays
    // otherwise strict.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    `connect-src ${connect}`,
    // onnxruntime-web spawns pthread workers and a blob: worker from the origin.
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
  ].join('; ');
}

// Insert the CSP header into the `/*` block of the template. The template already
// carries COOP/COEP (required for SharedArrayBuffer) and the cache rules.
export function withCsp(template, csp) {
  const marker = /(^\/\*\n)([\s\S]*?)(\n\n)/m;
  if (!marker.test(template)) throw new Error('public/_headers: /* block not found');
  return template.replace(marker, (_m, open, body, tail) => {
    if (/Content-Security-Policy:/.test(body)) return `${open}${body}${tail}`;
    return `${open}${body}\n  Content-Security-Policy: ${csp}${tail}`;
  });
}

// Only run when executed directly, so the exports stay importable for tests.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const assetBase = process.env.VITE_ASSET_BASE || '';
  const analyticsEndpoint = process.env.VITE_ANALYTICS_ENDPOINT || '';
  const webAnalyticsToken = process.env.VITE_CF_WEB_ANALYTICS_TOKEN || '';
  const csp = contentSecurityPolicy(assetBase, analyticsEndpoint, webAnalyticsToken);
  const template = existsSync(TEMPLATE) ? readFileSync(TEMPLATE, 'utf8') : '/*\n\n';
  const out = withCsp(template, csp);
  if (!existsSync(DIST)) {
    console.error('write-headers: dist/ not found — run `vite build` first.');
    process.exit(1);
  }
  writeFileSync(resolve(DIST, '_headers'), out);
  console.log(`write-headers: dist/_headers written (connect-src from ${assetBase || 'same-origin'}${analyticsEndpoint ? ` + ${analyticsEndpoint}` : ''}${webAnalyticsToken ? ' + Cloudflare Web Analytics' : ''})`);
  console.log(`  CSP: ${csp}`);
}
