import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { contentSecurityPolicy } from './scripts/write-headers.mjs';

// Stamped into the page at build/serve time so a stale document is obvious: the
// label, copy and behaviour of this harness change often, and a browser holding
// an old copy silently shows old text with no way to tell.
const BUILD_ID = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');

export default defineConfig(({ mode }) => {
  // Same CSP the deployed site gets (scripts/write-headers.mjs), so `vite dev`
  // and `vite preview` exercise the real policy rather than a laxer one.
  const env = loadEnv(mode, process.cwd(), '');
  const csp = contentSecurityPolicy(
    env.VITE_ASSET_BASE || '',
    env.VITE_ANALYTICS_ENDPOINT || '',
    env.VITE_CF_WEB_ANALYTICS_TOKEN || '',
  );
  return {
  base: './',
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [
    tailwindcss(),
    {
      // Vite's import analysis appends `?import` to the runtime URL that
      // onnxruntime-web uses for its public WASM loader. In dev that makes Vite
      // treat the file in /public as a source module and return a 500. Strip the
      // query so the static middleware serves the file exactly like preview does.
      name: 'serve-public-wasm',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url) {
            const [path, query] = req.url.split('?');
            if (query && path.startsWith('/wasm/')) req.url = path;
          }
          next();
        });
      },
    },
    {
      name: 'build-stamp',
      transformIndexHtml(html) {
        return html.replaceAll('__BUILD_ID__', BUILD_ID);
      },
    },
    {
      // Emits the service worker's precache list. Only production builds have a
      // hashed bundle set worth pinning; the dev server keeps the SW's shell
      // cache empty so HMR is never served stale.
      name: 'emit-precache-manifest',
      apply: 'build',
      generateBundle(_options, bundle) {
        const files = Object.keys(bundle).filter((file) =>
          /\.(?:js|css|html|woff2?)$/.test(file),
        );
        const urls = [...new Set(['/', '/index.html', '/inference-worker.js', ...files.map((file) => `/${file}`)])];
        this.emitFile({
          type: 'asset',
          fileName: 'precache-manifest.json',
          source: JSON.stringify({ buildId: BUILD_ID, urls }, null, 2),
        });
      },
    },
  ],
  worker: {
    format: 'es',
  },
  server: {
    // Expose vite dev server so the page (and chrome headless) can reach it.
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    headers: {
      // Cross-origin isolation enables SharedArrayBuffer, which onnxruntime-web
      // requires for its threaded WASM runtime (SIMD + multithreading).
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      // `no-cache` still lets a browser reuse a 304'd body, so an edited harness
      // can show old markup after a reload. `no-store` makes every load fetch the
      // current document. Fine in dev: the heavy artifacts are cached by the
      // service worker, not by the HTTP cache.
      'Cache-Control': 'no-store',
      'Content-Security-Policy': csp,
    },
  },
  preview: {
    // The production host sets these via public/_headers; mirror them locally so
    // `vite preview` matches the deployed behavior (and threaded WASM engages).
    host: true,
    port: 4173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Content-Security-Policy': csp,
    },
  },
  optimizeDeps: {
    // onnxruntime-web ships wasm bundles; include in optimization to avoid
    // browser-side import errors in the worker.
    include: [],
  },
  };
});