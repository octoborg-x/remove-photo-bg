// The app's privacy guarantee is that nothing leaves the device — no third-party
// resource loads. Webfonts are the easy way to break that silently: a CDN
// <link> adds an external request that no unit test would otherwise notice. This
// pins the policy: the page shell loads no external resources, fonts are
// self-hosted, and the CSP keeps the font/style origins same-origin.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..', '..', '..');

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

describe('self-hosted assets (no third-party resource loads)', () => {
  const html = read('index.html');

  it('index.html loads no external stylesheet, script, or font', () => {
    // `rel=canonical`/`rel=alternate` are absolute URLs by specification but
    // fetch nothing; every resource-loading link stays same-origin.
    const fetchingMarkup = html.replace(/<link\b[^>]*>/gi, (tag) =>
      /\brel=["'](?:canonical|alternate)["']/i.test(tag) ? '' : tag,
    );
    const externalResource = /<(?:link|script|img)\b[^>]*\b(?:href|src)=["']https?:\/\//i;
    expect(externalResource.test(fetchingMarkup)).toBe(false);
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });

  it('self-hosted fonts exist and are wired through src/fonts.css', () => {
    expect(existsSync(resolve(ROOT, 'src/assets/fonts/plus-jakarta-sans-latin.woff2'))).toBe(true);
    expect(existsSync(resolve(ROOT, 'src/assets/fonts/jetbrains-mono-latin.woff2'))).toBe(true);
    const css = read('src/fonts.css');
    expect(css).toMatch(/url\(['"]\.\/assets\/fonts\/plus-jakarta-sans-latin\.woff2['"]\)/);
    expect(css).toMatch(/url\(['"]\.\/assets\/fonts\/jetbrains-mono-latin\.woff2['"]\)/);
    expect(css).not.toMatch(/https?:\/\//);
  });

  it('the theme bootstrap is a same-origin classic script with no external loads', () => {
    expect(html).toMatch(/<script src="\.\/theme-init\.js"><\/script>/);
    const bootstrap = read('public/theme-init.js');
    expect(bootstrap).not.toMatch(/https?:\/\//);
  });

  it('the brand lockups (dark + light for dark mode) are self-hosted', () => {
    // The header shows a light-ink lockup in dark mode; both variants must be
    // local files so the no-third-party-request guarantee holds.
    for (const asset of ['smartcutai-lockup.png', 'smartcutai-lockup-light.png', 'smartcutai-mark.png']) {
      expect(existsSync(resolve(ROOT, 'public/assets/brand', asset))).toBe(true);
      expect(html).toContain(`./assets/brand/${asset}`);
    }
  });

  it('the footer vertical lockup (dark + light for dark mode) is self-hosted', () => {
    for (const asset of ['smartcutai-vertical.png', 'smartcutai-vertical-light.png']) {
      expect(existsSync(resolve(ROOT, 'public/assets/brand', asset))).toBe(true);
      expect(html).toContain(`./assets/brand/${asset}`);
    }
  });

  it('the CSP keeps font/style/connect origins same-origin', () => {
    const headers = read('scripts/write-headers.mjs');
    expect(headers).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(headers).toMatch(/font-src 'self'/);
    expect(headers).toMatch(/style-src 'self' 'unsafe-inline'"/);

    // Cloudflare Workers serves the build's `_headers`; write-headers.mjs fills
    // its `/*` block with the CSP at build time, so the template itself must
    // carry the cross-origin isolation the threaded WASM runtime needs.
    const served = read('public/_headers');
    expect(served).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(served).toMatch(/Cross-Origin-Embedder-Policy: require-corp/);
    expect(served).toMatch(/Cross-Origin-Opener-Policy: same-origin/);
  });
});
