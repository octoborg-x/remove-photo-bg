// Pins the model's output contract — the output is ALREADY a probability map
// (sigmoid baked into the graph, range [0,1]) — and that it is handled by ONE
// code path shared by every provider, so a provider-specific duplicate can never
// drift out of sync and reintroduce a second sigmoid (which silently squashes the
// mask into ≈[0.5,0.73] and composites a washed-out "ghost" image).
//
// Source-level, so it runs in CI without the (gitignored) model binary.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..', '..', '..');
const WORKER = readFileSync(resolve(ROOT, 'public/inference-worker.js'), 'utf8');
const MANIFEST = JSON.parse(readFileSync(resolve(ROOT, 'public/models-manifest.json'), 'utf8'));
const MODEL_CARD = readFileSync(resolve(ROOT, 'MODEL_CARD.md'), 'utf8');

describe('model output contract is probability-only and shared across providers', () => {
  it('every served model declares outputIsProbability: true', () => {
    expect(MANIFEST.models.length).toBeGreaterThan(0);
    for (const model of MANIFEST.models) {
      expect(model.outputIsProbability).toBe(true);
    }
  });

  it('the model card documents the sigmoid-baked contract', () => {
    expect(MODEL_CARD).toMatch(/sigmoid is \*\*baked into the graph\*\*/i);
    expect(MODEL_CARD).toMatch(/do not apply sigmoid again/i);
    expect(MODEL_CARD).toMatch(/probabilities in `?\[0,1\]`?/i);
  });

  it('applies sigmoid in exactly one place, and only when the model is NOT a probability map', () => {
    // The only sigmoid-equivalent in the shipped worker.
    const sigmoids = WORKER.match(/1 \/ \(1 \+ Math\.exp\([^)]*\)\)/g) ?? [];
    expect(sigmoids.length).toBe(1);
    // …and it is selected from the per-model output contract, never applied
    // unconditionally. The free model keeps `none`; a logits export asks for
    // `sigmoid`; an unnormalised matte export asks for `minmax`.
    expect(WORKER).toMatch(
      /const mode = outputNormalization \|\| \(outputIsProbability \? 'none' : 'sigmoid'\);/,
    );
    expect(WORKER).toMatch(/else if \(mode === 'sigmoid'\)/);
  });

  it('has a single inference function shared by every provider (no per-provider mask branch)', () => {
    const defs = WORKER.match(/function runInference\s*\(/g) ?? [];
    expect(defs.length).toBe(1);
    // Exactly one call site: the GPU→CPU retry no longer re-runs inside this
    // worker (which could inherit a corrupted ORT module). It signals a restart
    // instead, and the retry runs on a fresh worker through this same function.
    const calls = WORKER.match(/await runInference\(/g) ?? [];
    expect(calls.length).toBe(1);
  });

  it('never rebuilds a WASM session inside the worker after a GPU run fails', () => {
    // A GPU run that aborts mid-execution can leave the shared ORT module in a
    // bad state; rebuilding a WASM session in the SAME worker (createSession in
    // the run handler) would inherit it and silently return a flat mask. The
    // worker must instead ask the main thread to restart on a fresh worker.
    expect(WORKER).toMatch(/kind: 'provider-restart'/);
    // No second session is created anywhere in the run path.
    const calls = WORKER.match(/await createSession\(/g) ?? [];
    expect(calls.length).toBe(1); // only the one in the set-model handler
  });

  it('does not create a second ONNX session or a second mask normaliser anywhere shipped', () => {
    // Only the one worker creates a session (see single-inference-worker.test.ts);
    // here we also pin that no provider-specific sigmoid was added.
    const providerSigmoid = /if\s*\(\s*(?:lastProvider|provider|ep)\s*===\s*['"]webgpu['"][^)]*\)\s*\{[^}]*Math\.exp/s;
    expect(providerSigmoid.test(WORKER)).toBe(false);
  });

  it('normalises the mask in exactly one place (no per-provider duplicate)', () => {
    // One normaliser function, called from the one inference path.
    expect(WORKER.match(/function normaliseMask\(/g)?.length).toBe(1);
    expect(WORKER.match(/= normaliseMask\(out\)/g)?.length).toBe(1);
    // Its three supported output modes, no per-provider branch.
    expect(WORKER).toMatch(/mode === 'minmax'/);
    expect(WORKER).toMatch(/mode === 'sigmoid'/);
    expect(WORKER).toMatch(/mask\.set\(out\)/);
  });

  it('loads the SAME model artifact on every provider (no per-provider model URL)', () => {
    // The worker builds the session from one `modelUrl` for whichever execution
    // provider it is trying; there is no branch that swaps in a different
    // artifact per provider (which would risk a logits-output variant on one
    // path while the other runs probability-only post-processing).
    const perProviderModelUrl =
      /if\s*\(\s*(?:ep|lastProvider|provider)\s*===\s*['"]webgpu['"][^)]*\)\s*\{[^}]*modelUrl\s*=/s;
    expect(perProviderModelUrl.test(WORKER)).toBe(false);
    // The output contract is a per-model property sent with set-model, not a
    // per-provider constant.
    expect(WORKER).toMatch(/outputIsProbability\s*=\s*msg\.outputIsProbability/);
  });
});
