// NVK Agent — tests for model visibility (2026-12-07).
// Run: npx tsx --test tests/model-visibility.test.ts
// Two rules, both pure: the 4B WebLLM model is desktop-WebGPU only, and
// sidecar models (Ollama on a Mac) only run where Ollama can exist — a
// local dev server. On the hosted site they are dead options and must be
// hidden, so they can never be picked where they cannot run.

import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_CATALOG, type ModelDescriptor } from '../src/intelligence/model-registry';
import { visibleModels, sidecarHidden, isLocalHost } from '../src/intelligence/model-visibility';
import { WEBLLM_MODEL_ID } from '../src/intelligence/webllm-engine';

const HOSTED = { webgpuAvailable: false, lowMemoryDevice: true, hostname: 'nvkglobal.github.io' };
const LOCALHOST = { webgpuAvailable: true, lowMemoryDevice: false, hostname: 'localhost' };
const DESKTOP = { webgpuAvailable: true, lowMemoryDevice: false, hostname: 'example.com' };

test('isLocalHost is true only for localhost, 127.0.0.1, or no window', () => {
  assert.equal(isLocalHost('localhost'), true);
  assert.equal(isLocalHost('127.0.0.1'), true);
  assert.equal(isLocalHost(''), true);
  assert.equal(isLocalHost('nvkglobal.github.io'), false);
  assert.equal(isLocalHost('example.com'), false);
});

test('sidecar models are hidden on the hosted site', () => {
  const ids = visibleModels(MODEL_CATALOG, HOSTED).map((m) => m.id);
  assert.ok(!ids.includes('qwen3:8b'), 'qwen3:8b must not be offered on the hosted site');
  assert.ok(!ids.includes('qwen3:4b'), 'qwen3:4b must not be offered on the hosted site');
  assert.equal(sidecarHidden(MODEL_CATALOG, HOSTED), true);
});

test('sidecar models are shown on localhost (where Ollama can exist)', () => {
  const ids = visibleModels(MODEL_CATALOG, LOCALHOST).map((m) => m.id);
  assert.ok(ids.includes('qwen3:8b'));
  assert.ok(ids.includes('qwen3:4b'));
  assert.equal(sidecarHidden(MODEL_CATALOG, LOCALHOST), false);
});

test('the 4B WebLLM model is hidden without WebGPU and shown on a desktop with WebGPU', () => {
  const hostedIds = visibleModels(MODEL_CATALOG, HOSTED).map((m) => m.id);
  assert.ok(!hostedIds.includes(WEBLLM_MODEL_ID));
  const desktopIds = visibleModels(MODEL_CATALOG, DESKTOP).map((m) => m.id);
  assert.ok(desktopIds.includes(WEBLLM_MODEL_ID));
});

test('the 4B WebLLM model stays hidden on a low-memory device even with WebGPU', () => {
  const ids = visibleModels(MODEL_CATALOG, {
    webgpuAvailable: true,
    lowMemoryDevice: true,
    hostname: 'example.com',
  }).map((m) => m.id);
  assert.ok(!ids.includes(WEBLLM_MODEL_ID));
});

test('the 0.5B default model is offered everywhere', () => {
  for (const opts of [HOSTED, LOCALHOST, DESKTOP]) {
    const ids = visibleModels(MODEL_CATALOG, opts).map((m) => m.id);
    assert.ok(ids.length > 0);
    assert.ok(ids.includes(MODEL_CATALOG[0].id));
  }
});

test('visibleModels does not mutate the catalog', () => {
  const before = MODEL_CATALOG.map((m) => m.id).join(',');
  visibleModels(MODEL_CATALOG, HOSTED);
  assert.equal(MODEL_CATALOG.map((m) => m.id).join(','), before);
});

test('a minimal fake catalog follows the same rules', () => {
  const fake: ModelDescriptor[] = [
    {
      id: 'qwen3:8b', name: 'Sidecar', family: 'Qwen', parameters: '8B',
      downloadSizeMb: 5000, requiredRamGb: 16, runtime: 'sidecar',
      quantization: 'Q4', description: '', expectedSha256: null,
      isInstalled: false, isLoaded: false, isRecommended: false,
    },
    {
      id: 'smol', name: 'Local', family: 'SmolLM', parameters: '0.5B',
      downloadSizeMb: 460, requiredRamGb: 1, runtime: 'wasm_cpu',
      quantization: 'Q8', description: '', expectedSha256: null,
      isInstalled: false, isLoaded: false, isRecommended: true,
    },
  ];
  assert.deepEqual(visibleModels(fake, HOSTED).map((m) => m.id), ['smol']);
  assert.deepEqual(visibleModels(fake, LOCALHOST).map((m) => m.id), ['qwen3:8b', 'smol']);
});
