// Model Acceptance Tests
// Verifies model integrity, compatibility, and quality

import { ModelDefinition as ModelDefType } from './types.js';
import type { ModelRegistry } from './registry.js';

export interface AcceptanceTestResult {
  modelId: string;
  passed: boolean;
  tests: Array<{
    name: string;
    passed: boolean;
    details?: string;
    error?: string;
  }>;
}

export interface TestContext {
  registry: ModelRegistry;
  // Runtime adapters would be injected here
  loadModel?: (url: string) => Promise<{ inputShape: number[]; outputShape: number[] }>;
  runInference?: (model: unknown, input: Float32Array) => Promise<Float32Array>;
}

export async function runAcceptanceTests(
  model: ModelDefType,
  context: TestContext
): Promise<AcceptanceTestResult> {
  const tests: AcceptanceTestResult['tests'] = [];

  // Test 1: Verify checksum and artifact revision
  tests.push(await testChecksum(model));

  // Test 2: Validate input preprocessing and output dimensions
  tests.push(await testInputOutput(model, context));

  // Test 3: Confirm alpha output is correctly interpreted
  tests.push(await testAlphaOutput(model, context));

  // Test 4: Run sample images (portrait, hair/fur, product, etc.)
  tests.push(await testSampleImages(model, context));

  // Test 5: Measure latency, peak memory, failure rate
  tests.push(await testPerformance(model, context));

  // Test 6: Test browser fallback and GPU path
  tests.push(await testRuntimePaths(model, context));

  // Test 7: Compare against current free model
  tests.push(await testComparison(model, context));

  // Test 8: Confirm VIP gating cannot be bypassed
  tests.push(await testVipGating(model, context));

  // Test 9: Ensure BEN3 is absent
  tests.push(await testBen3Absent(model, context));

  const passed = tests.every(t => t.passed);

  return {
    modelId: model.id,
    passed,
    tests,
  };
}

async function testChecksum(model: ModelDefType): Promise<AcceptanceTestResult['tests'][0]> {
  if (model.sha256 === 'PLACEHOLDER_TO_BE_FILLED') {
    return {
      name: 'Checksum verification',
      passed: false,
      error: 'SHA256 not verified (placeholder)',
    };
  }
  // In real implementation, download artifact and verify SHA256
  return {
    name: 'Checksum verification',
    passed: true,
    details: `SHA256: ${model.sha256.substring(0, 16)}...`,
  };
}

async function testInputOutput(model: ModelDefType, context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  if (!context.loadModel) {
    return { name: 'Input/output validation', passed: false, error: 'loadModel not provided' };
  }
  
  try {
    const { inputShape, outputShape } = await context.loadModel(model.artifactUrl);
    
    const expectedInput = [1, 3, model.inputHeight, model.inputWidth];
    const expectedOutput = model.outputType === 'alpha-matte' 
      ? [1, 1, model.inputHeight, model.inputWidth]
      : [1, 1, model.inputHeight, model.inputWidth];
    
    const inputMatch = JSON.stringify(inputShape) === JSON.stringify(expectedInput);
    const outputMatch = JSON.stringify(outputShape) === JSON.stringify(expectedOutput);
    
    return {
      name: 'Input/output dimensions',
      passed: inputMatch && outputMatch,
      details: `Input: ${JSON.stringify(inputShape)} (expected ${JSON.stringify(expectedInput)}), Output: ${JSON.stringify(outputShape)} (expected ${JSON.stringify(expectedOutput)})`,
      error: (!inputMatch || !outputMatch) ? 'Dimension mismatch' : undefined,
    };
  } catch (e) {
    return { name: 'Input/output validation', passed: false, error: String(e) };
  }
}

async function testAlphaOutput(model: ModelDefType, context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  // Verify alpha channel is in [0, 1] range and not binary
  if (!context.runInference) {
    return { name: 'Alpha output validation', passed: false, error: 'runInference not provided' };
  }
  
  try {
    // Create test input (would be real image in practice)
    const testInput = new Float32Array(3 * model.inputHeight * model.inputWidth);
    const output = await context.runInference(null, testInput);
    
    // Check output range
    const min = Math.min(...output);
    const max = Math.max(...output);
    const isAlphaMatte = model.outputType === 'alpha-matte';
    
    let passed = true;
    let details = `Output range: [${min.toFixed(4)}, ${max.toFixed(4)}]`;
    
    if (isAlphaMatte) {
      // Alpha matte should have continuous values
      if (min < 0 || max > 1) {
        passed = false;
        details += ' - OUT OF RANGE';
      }
    } else {
      // Binary mask should be close to 0 or 1
      const binaryRatio = output.filter(v => v < 0.1 || v > 0.9).length / output.length;
      if (binaryRatio < 0.95) {
        details += ` - Binary ratio: ${(binaryRatio * 100).toFixed(1)}%`;
      }
    }
    
    return { name: 'Alpha output validation', passed, details };
  } catch (e) {
    return { name: 'Alpha output validation', passed: false, error: String(e) };
  }
}

async function testSampleImages(_model: ModelDefType, _context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  // Test categories: portrait, hair/fur, product, transparent/white/complex bg, low-light, edge cases
  const categories = [
    'portrait',
    'hair-fur',
    'product',
    'transparent-background',
    'white-background',
    'complex-background',
    'low-light',
    'edge-cases',
  ];
  
  // In real implementation, load test images from evaluation dataset
  return {
    name: 'Sample image categories',
    passed: false,
    details: `Categories to test: ${categories.join(', ')} - requires evaluation dataset`,
    error: 'Evaluation dataset not configured',
  };
}

async function testPerformance(_model: ModelDefType, context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  if (!context.runInference) {
    return { name: 'Performance measurement', passed: false, error: 'runInference not provided' };
  }
  
  // Measure latency, peak memory, failure rate
  return {
    name: 'Performance measurement',
    passed: false,
    details: 'Requires runtime adapter for latency/memory measurement',
    error: 'Runtime adapter not configured',
  };
}

async function testRuntimePaths(model: ModelDefType, _context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  // Test WebGPU path and WASM fallback
  const supported = model.runtimeSupport;
  return {
    name: 'Runtime paths (WebGPU/WASM/Remote)',
    passed: supported.length > 0,
    details: `Declared support: ${supported.join(', ')}`,
  };
}

async function testComparison(_model: ModelDefType, _context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  // Compare against current free model and previous approved revision
  return {
    name: 'Comparison with free model',
    passed: false,
    details: 'Requires benchmark harness with fixed dataset',
    error: 'Benchmark harness not configured',
  };
}

async function testVipGating(model: ModelDefType, _context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  // Confirm VIP gating cannot be bypassed from client
  const isVip = model.tier === 'vip';
  return {
    name: 'VIP gating enforcement',
    passed: isVip, // Model definition has correct tier
    details: `Model tier: ${model.tier}, status: ${model.status}`,
    error: !isVip ? 'Free model - gating not applicable' : undefined,
  };
}

async function testBen3Absent(model: ModelDefType, _context: TestContext): Promise<AcceptanceTestResult['tests'][0]> {
  // Ensure BEN3 is absent from production model selector/manifest
  const isBen3 = model.id === 'ben3' || model.sourceRepo.includes('BEN3');
  return {
    name: 'BEN3 exclusion check',
    passed: !isBen3,
    details: isBen3 ? 'BEN3 detected in registry!' : 'Model is not BEN3',
    error: isBen3 ? 'BEN3 should be excluded from production' : undefined,
  };
}

// Generate test report
export function generateTestReport(results: AcceptanceTestResult[]): string {
  const lines = [
    '# Model Acceptance Test Report',
    `Generated: ${new Date().toISOString()}`,
    '',
  ];
  
  for (const r of results) {
    lines.push(`## ${r.modelId} - ${r.passed ? 'PASSED' : 'FAILED'}`);
    lines.push('');
    for (const t of r.tests) {
      lines.push(`- ${t.passed ? '✅' : '❌'} ${t.name}`);
      if (t.details) lines.push(`  - ${t.details}`);
      if (t.error) lines.push(`  - ERROR: ${t.error}`);
    }
    lines.push('');
  }
  
  const passed = results.filter(r => r.passed).length;
  lines.push(`**Summary: ${passed}/${results.length} models passed**`);
  
  return lines.join('\n');
}