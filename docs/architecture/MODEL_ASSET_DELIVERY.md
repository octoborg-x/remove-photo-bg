# Model Asset Delivery

How model artifacts (ONNX, WASM) are stored, versioned, and delivered to clients.

## Delivery Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   R2 Bucket     │────▶│  Cloudflare CDN  │────▶│   Client        │
│  model-assets   │     │  (Custom Domain) │     │  (Browser)      │
└─────────────────┘     └──────────────────┘     └─────────────────┘
        │                       │                       │
        │ SHA256 verified       │ Cached, compressed    │ Fetch via
        │ Immutable versions    │ Edge locations        │ Worker redirect
        │                       │                       │
        ▼                       ▼                       ▼
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│ models-manifest.json    │  Cache-Control   │     │  onnxruntime-web │
│ (versioned)             │  public, max-age │     │  loads model     │
└─────────────────┘     └──────────────────┘     └─────────────────┘
```

## Asset Organization

### R2 Bucket Structure

```
model-assets/
├── models-manifest.json          # Current manifest (versioned)
├── models-manifest.v1.json       # Archived manifest v1
├── models-manifest.v2.json       # Archived manifest v2
├── models/
│   ├── birefnet-lite-512-int8.onnx
│   ├── birefnet-hr-matting.onnx
│   ├── ben2-base.onnx
│   ├── birefnet-v2-dis5k.onnx
│   └── birefnet-v2-lite-dis5k.onnx
└── wasm/
    ├── ort-wasm-simd-threaded.jsep.wasm
    ├── ort-wasm-simd-threaded.jsep.wasm.map
    └── ort-wasm.wasm
```

### Manifest Schema

```json
{
  "version": 2,
  "generatedAt": "2026-01-15T10:00:00Z",
  "models": [
    {
      "id": "birefnet-lite-512-int8",
      "artifactUrl": "https://assets.smartcut-ai.com/models/birefnet-lite-512-int8.onnx",
      "sha256": "a1b2c3d4...",
      "sizeBytes": 57950000,
      "runtime": ["webgpu", "wasm"]
    }
  ],
  "wasm": {
    "simdThreaded": {
      "url": "https://assets.smartcut-ai.com/wasm/ort-wasm-simd-threaded.jsep.wasm",
      "sha256": "e5f6g7h8...",
      "sizeBytes": 27797170
    },
    "fallback": {
      "url": "https://assets.smartcut-ai.com/wasm/ort-wasm.wasm",
      "sha256": "i9j0k1l2...",
      "sizeBytes": 15000000
    }
  }
}
```

## Versioning Strategy

### Manifest Versioning

- Manifest is **versioned** (`models-manifest.v{N}.json`)
- Current manifest at `models-manifest.json` (no version in name)
- Clients cache manifest with `Cache-Control: public, max-age=3600`
- On update: write new versioned manifest, then atomically update current

### Asset Immutability

- **Never overwrite** existing model/WASM files
- New version = new filename (e.g., `model_v2.onnx`)
- Manifest points to new filename
- Old assets retained for rollback

### SHA256 Verification

Every asset in manifest includes SHA256:
- Verified at upload time (`scripts/r2-upload-assets.ts`)
- Verified at download time (client can verify)
- Mismatch = corrupted download, retry with cache bust

## Worker Delivery Logic

### Route: `GET /models-manifest.json`

```typescript
// 1. Try R2 first
const r2Object = await env.MODEL_ASSETS.get('models-manifest.json');
if (r2Object) return r2Object;

// 2. Fallback to static asset (built into Worker)
return env.ASSETS.fetch('https://dummy/models-manifest.json');
```

### Route: `GET /models/*` and `GET /wasm/*`

```typescript
// Redirect to R2 custom domain (assets.smartcut-ai.com)
const assetPath = path.startsWith('/models/') ? `models/${path.slice(7)}` : `wasm/${path.slice(6)}`;
const redirectUrl = `${env.R2_PUBLIC_DOMAIN}/${assetPath}`;
return Response.redirect(redirectUrl, 302);
```

**Why redirect?**
- CDN caches at edge
- No Worker CPU for large file transfer
- R2 custom domain handles range requests, compression
- Worker stays lightweight

## Client-Side Loading

### Model Loading Flow

```typescript
// 1. Fetch manifest
const manifest = await fetch('/models-manifest.json').then(r => r.json());

// 2. Select model based on tier
const model = manifest.models.find(m => m.id === selectedModelId);

// 3. Verify SHA256 (optional but recommended)
const response = await fetch(model.artifactUrl);
const buffer = await response.arrayBuffer();
const hash = await crypto.subtle.digest('SHA-256', buffer);
const hex = Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
if (hex !== model.sha256) throw new Error('Model integrity check failed');

// 4. Load in ONNX Runtime
const session = await ort.InferenceSession.create(model.artifactUrl, {
  executionProviders: ['webgpu', 'wasm'],
});
```

### WASM Loading

```typescript
// ONNX Runtime Web auto-loads WASM from CDN
// But we can override for our custom domain:
ort.env.wasm.wasmPaths = 'https://assets.smartcut-ai.com/wasm/';
ort.env.wasm.simd = true;
ort.env.wasm.threads = true;
```

## Cache Strategy

### Cache-Control Headers

| Asset Type | Cache-Control | Rationale |
|------------|---------------|-----------|
| `models-manifest.json` | `public, max-age=3600, stale-while-revalidate=86400` | Hourly check, serve stale up to 1 day |
| `.onnx` models | `public, max-age=31536000, immutable` | Yearly, never changes (immutable filename) |
| `.wasm` binaries | `public, max-age=31536000, immutable` | Yearly, never changes |
| `.wasm.map` | `public, max-age=31536000, immutable` | Yearly, never changes |

### Cloudflare CDN Settings

- **Cache Everything**: On for `assets.smartcut-ai.com/*`
- **Edge Cache TTL**: Respect origin headers
- **Browser Cache TTL**: Respect origin headers
- **Always Online**: On (serve stale if origin down)
- **Compression**: Brotli + Gzip (automatic for .onnx/.wasm)

## Upload Process

### Inventory (`npm run r2:inventory`)

```bash
# Scans public/ for assets > 25 MiB
# Outputs scripts/r2-asset-inventory.json
{
  "largeAssets": [
    { "path": "public/models/model_512_int8_fp16.onnx", "size": 57950000, "sha256": "..." },
    { "path": "public/wasm/ort-wasm-simd-threaded.jsep.wasm", "size": 27797170, "sha256": "..." }
  ],
  "smallAssets": [...]
}
```

### Upload (`npm run r2:upload`)

```bash
# 1. Computes SHA256 for each file
# 2. Multipart upload for > 100 MB
# 3. Verifies SHA256 after upload
# 4. Updates manifest.json with new versions
# 5. Archives old manifest
```

### Dry Run (`npm run r2:upload:dry`)

Shows what would be uploaded without making changes.

## Integrity Verification

### At Upload

```typescript
// scripts/r2-upload-assets.ts
const fileHash = await computeSHA256(filePath);
const uploaded = await r2.put(key, fileStream);
const verifyHash = await computeSHA256FromR2(key);
assert(fileHash === verifyHash, 'Upload verification failed');
```

### At Download (Client)

```typescript
// Optional: verify in browser
const model = manifest.models.find(m => m.id === selectedId);
const response = await fetch(model.artifactUrl);
const buffer = await response.arrayBuffer();
const hash = await crypto.subtle.digest('SHA-256', buffer);
const hex = bytesToHex(hash);
if (hex !== model.sha256) {
  // Corrupted - clear cache, retry
  await caches.delete(model.artifactUrl);
  throw new Error('Model integrity check failed');
}
```

### At Runtime (Worker)

Worker can verify on redirect (optional):
```typescript
// For critical assets, verify before redirect
const obj = await env.MODEL_ASSETS.get(key, { onlyIf: { etagMatches: model.sha256 } });
if (!obj) throw new Error('Asset integrity mismatch');
```

## Rollback Procedure

### Model Asset Rollback

```bash
# 1. Revert manifest to previous version
wrangler r2 object get model-assets/models-manifest.v1.json --env production > manifest.json
wrangler r2 object put model-assets/models-manifest.json --file=manifest.json --env production

# 2. Purge CDN cache
curl -X POST "https://api.cloudflare.com/client/v4/zones/<zone_id>/purge_cache" \
  -H "Authorization: Bearer <CF_API_TOKEN>" \
  -d '{"files":["https://assets.smartcut-ai.com/models-manifest.json"]}'

# 3. Old model files still exist in R2 (immutable)
#    New manifest points to old filenames
```

### WASM Rollback

Same process - manifest points to old WASM filenames.

## Monitoring

### Key Metrics

| Metric | Target | Alert |
|--------|--------|-------|
| Manifest fetch latency | < 100ms | > 500ms |
| Model download latency (p99) | < 2s | > 10s |
| SHA256 mismatch rate | 0% | > 0% |
| R2 GET errors | 0% | > 0.1% |
| Cache hit ratio | > 95% | < 90% |

### Logs

```bash
# Worker asset redirect logs
wrangler tail --env production --format=json | jq 'select(.path | startswith("/models/") or startswith("/wasm/"))'
```

---

## Future Improvements

1. **Signed URLs for private models** - If VIP models need auth
2. **Delta updates** - Binary patches for model updates
3. **Preload hints** - `<link rel="preload">` for likely models
4. **Client-side caching** - IndexedDB cache with version check
5. **Usage analytics** - Which models downloaded (privacy-safe)

---

*Last updated: 2026-01-15*