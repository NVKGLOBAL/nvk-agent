/**
 * NVK Agent — local-model download integrity tests (v0.1.10, 2026-12-02).
 *
 * Run: npm test
 *
 * The download used to be provable only as "it loaded" — the size was a
 * stale guess (~350 MB; the hub says 482,326,147 bytes) and nothing ever
 * checked the bytes that arrived. These tests pin the integrity module:
 * hub metadata (size + LFS SHA-256) from a stubbed HF tree API, the
 * SHA-256 helper against the known "abc" vector, and the cached-weights
 * verifier's honest "unavailable" in Node (no Cache API here).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  fetchHubWeightsMeta,
  formatBytes,
  sha256Hex,
  verifyCachedWeights,
  WEIGHTS_FILES,
} from '../src/intelligence/model-integrity';

const QWEN_SHA = '068cad70fa3850652e6ebc0ad7a49847568f32e6eda5a8527e5893de9a7b8939';

test('integrity: the default model loads the quantized merged decoder file', () => {
  assert.deepEqual(WEIGHTS_FILES['Xenova/Qwen1.5-0.5B-Chat'], [
    'onnx/decoder_model_merged_quantized.onnx',
  ]);
});

test('integrity: sha256Hex matches the known vector for "abc"', async () => {
  const hex = await sha256Hex(new TextEncoder().encode('abc'));
  assert.equal(hex, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('integrity: formatBytes uses real byte math', () => {
  assert.equal(formatBytes(482326147), '460.0 MB');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
});

test('integrity: hub metadata returns size + LFS SHA-256 from the tree API', async () => {
  const stubFetch = (async (url: string) => {
    assert.match(url, /huggingface\.co\/api\/models\/Xenova\/Qwen1\.5-0\.5B-Chat\/tree\/main\/onnx/);
    return new Response(JSON.stringify([
      {
        path: 'onnx/decoder_model_merged_quantized.onnx',
        size: 482326147,
        lfs: { oid: QWEN_SHA, size: 482326147, pointerSize: 134 },
      },
      { path: 'onnx/model.onnx', size: 1873498357, lfs: { oid: '00'.repeat(32), size: 1873498357 } },
    ]), { status: 200 });
  }) as unknown as typeof fetch;
  const meta = await fetchHubWeightsMeta('Xenova/Qwen1.5-0.5B-Chat', stubFetch);
  assert.ok(meta);
  assert.equal(meta.length, 1);
  assert.equal(meta[0].file, 'onnx/decoder_model_merged_quantized.onnx');
  assert.equal(meta[0].sizeBytes, 482326147);
  assert.equal(meta[0].sha256, QWEN_SHA);
});

test('integrity: hub metadata is null when the hub cannot be reached', async () => {
  const failingFetch = (async () => {
    throw new Error('network down');
  }) as unknown as typeof fetch;
  assert.equal(await fetchHubWeightsMeta('Xenova/Qwen1.5-0.5B-Chat', failingFetch), null);
  const badFetch = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
  assert.equal(await fetchHubWeightsMeta('Xenova/Qwen1.5-0.5B-Chat', badFetch), null);
});

test('integrity: hub metadata is null for an unknown model', async () => {
  const stubFetch = (async () => new Response('[]', { status: 200 })) as unknown as typeof fetch;
  assert.equal(await fetchHubWeightsMeta('Xenova/Does-Not-Exist', stubFetch), null);
});

test('integrity: cached-weights verification is unavailable without a Cache API', async () => {
  // Node has no Cache API — the verifier must say so, never fake a check.
  assert.equal(typeof (globalThis as any).caches, 'undefined');
  const report = await verifyCachedWeights('Xenova/Qwen1.5-0.5B-Chat', [
    { file: 'onnx/decoder_model_merged_quantized.onnx', sizeBytes: 482326147, sha256: QWEN_SHA },
  ]);
  assert.equal(report.available, false);
  assert.equal(report.overall, 'unavailable');
  assert.match(report.detail, /no Cache API/);
});
