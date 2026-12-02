/**
 * NVK Agent — diagnostics path tests (v0.1.10, 2026-12-02).
 *
 * Run: npm test
 *
 * The diagnostics must state plainly which inference path answered the
 * most recent run — local model, free cloud gateway, owner cloud key,
 * or demo mode — with the evidence id that proves it. And the model
 * integrity check must PASS only on a SHA-256 match against hub
 * metadata. Both helpers are pure functions of their inputs, tested
 * here without a browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { integrityCheck, lastAnswerCheck } from '../src/intelligence/diagnostics';
import { describeRoute } from '../src/intelligence/router';
import type { GenerationEvent } from '../src/intelligence/pipeline';
import type { WeightsIntegrityReport } from '../src/intelligence/model-integrity';

function gen(partial: Partial<GenerationEvent>): GenerationEvent {
  return {
    id: 'gen-1',
    at: Date.now(),
    modelId: null,
    tokensPerSecond: null,
    elapsedMs: 1234,
    demoMode: false,
    stages: [],
    route: 'local',
    evidenceId: null,
    gatewayCharsPerSecond: null,
    ...partial,
  };
}

test('diagnostics path: no run yet is not-wired, never a claim', () => {
  const check = lastAnswerCheck(null);
  assert.equal(check.result, 'not-wired');
  assert.match(check.detail, /No run yet/);
});

test('diagnostics path: a gateway run names the gateway, the rate and the evidence', () => {
  const check = lastAnswerCheck(gen({
    route: 'cloud-gateway',
    modelId: 'cloud:gateway:kilo',
    evidenceId: 'ev-abc123',
    gatewayCharsPerSecond: 166.7,
  }));
  assert.equal(check.result, 'pass');
  assert.match(check.detail, /free cloud gateway \(Kilo, tier kilo\)/);
  assert.match(check.detail, /166\.7 chars\/s/);
  assert.match(check.detail, /ev-abc123/);
});

test('diagnostics path: a local run names the model and its tok/s', () => {
  const check = lastAnswerCheck(gen({
    route: 'local',
    modelId: 'Xenova/Qwen1.5-0.5B-Chat',
    tokensPerSecond: 1.7,
    evidenceId: 'ev-local1',
  }));
  assert.equal(check.result, 'pass');
  assert.match(check.detail, /local model Xenova\/Qwen1\.5-0\.5B-Chat/);
  assert.match(check.detail, /1\.7 tok\/s/);
  assert.match(check.detail, /ev-local1/);
});

test('diagnostics path: a demo-mode run says demo mode, with its evidence', () => {
  const check = lastAnswerCheck(gen({
    route: 'local',
    modelId: null,
    demoMode: true,
    evidenceId: 'ev-demo1',
  }));
  assert.equal(check.result, 'pass');
  assert.match(check.detail, /demo mode — no model answered/);
  assert.match(check.detail, /ev-demo1/);
});

test('diagnostics path: describeRoute labels every route', () => {
  assert.equal(describeRoute('cloud-gateway', 'cloud:gateway:kilo'), 'free cloud gateway (Kilo, tier kilo)');
  assert.equal(describeRoute('cloud-gateway', null), 'free cloud gateway (Kilo)');
  assert.equal(describeRoute('local', 'Xenova/Qwen1.5-0.5B-Chat'), 'local model Xenova/Qwen1.5-0.5B-Chat');
  assert.equal(describeRoute('cloud-openai', 'cloud:openai'), 'cloud provider (OpenAI, owner key)');
  assert.equal(describeRoute('local', null, true), 'demo mode — no model answered');
});

test('diagnostics integrity: no model loaded fails (unmeasured)', () => {
  const check = integrityCheck('idle', null);
  assert.equal(check.result, 'fail');
  assert.match(check.detail, /unmeasured/);
});

test('diagnostics integrity: a loaded model with no report yet is not-wired', () => {
  const check = integrityCheck('ready', null);
  assert.equal(check.result, 'not-wired');
  assert.match(check.detail, /still running/);
});

test('diagnostics integrity: only a SHA match passes', () => {
  const verified: WeightsIntegrityReport = {
    available: true,
    files: [{
      file: 'onnx/decoder_model_merged_quantized.onnx',
      found: true,
      cachedBytes: 482326147,
      sha256: '068cad70fa3850652e6ebc0ad7a49847568f32e6eda5a8527e5893de9a7b8939',
      expectedBytes: 482326147,
      expectedSha256: '068cad70fa3850652e6ebc0ad7a49847568f32e6eda5a8527e5893de9a7b8939',
      sizeMatches: true,
      shaMatches: true,
    }],
    overall: 'verified',
    detail: 'Weights verified against hub metadata: decoder_model_merged_quantized.onnx 460.0 MB, SHA-256 068cad70fa38… matches.',
  };
  const pass = integrityCheck('ready', verified);
  assert.equal(pass.result, 'pass');
  assert.match(pass.detail, /SHA-256 068cad70fa38/);

  const mismatch: WeightsIntegrityReport = {
    ...verified,
    overall: 'mismatch',
    detail: 'Weights mismatch hub metadata: decoder_model_merged_quantized.onnx (460.0 MB cached vs 460.0 MB expected, SHA differs).',
    files: [{ ...verified.files[0], shaMatches: false }],
  };
  assert.equal(integrityCheck('ready', mismatch).result, 'fail');

  const unverified: WeightsIntegrityReport = {
    available: true,
    files: [],
    overall: 'unverified',
    detail: 'Weights present but hub metadata was unreachable — size/SHA reported, not verified.',
  };
  assert.equal(integrityCheck('ready', unverified).result, 'not-wired');
});
