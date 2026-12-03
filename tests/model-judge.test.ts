/**
 * NVK Agent — second-model judge tests (AETHER Phase 1, Step 3).
 *
 * Covers judgeWithModel with fake engines (no model, no network):
 * agreement, disagreement, unparsed replies, engine failure, and
 * logprob passthrough. The deterministic verdict is never overridden
 * anywhere here — the judge only reports its opinion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildModelJudgePrompt,
  judgeWithModel,
  type ModelJudgeEngine,
} from '../src/intelligence/model-judge';
import type { JudgeVerdict } from '../src/intelligence/judge';

function verdict(passed: boolean): JudgeVerdict {
  return {
    passed,
    score: passed ? 0.9 : 0.3,
    reasons: [passed ? 'all checks passed' : 'rubric RSN-01 FAILED: wrong answer'],
    review: [],
  };
}

function fakeEngine(
  text: string,
  extras: Record<string, unknown> = {},
): ModelJudgeEngine {
  return {
    async generate() {
      return {
        text,
        tokensPerSecond: 30,
        elapsedMs: 100,
        modelId: 'qwen3:8b',
        ...extras,
      };
    },
  };
}

/* --- 1. Prompt ---------------------------------------------------------- */

test('model-judge: prompt carries the verdict + case, demands strict JSON', () => {
  const prompt = buildModelJudgePrompt(verdict(false), 'intent search; answer produced; evidence stored; blocked false');
  assert.ok(prompt.includes('FAIL (score 0.3)'));
  assert.ok(prompt.includes('rubric RSN-01 FAILED'));
  assert.ok(prompt.includes('intent search'));
  assert.ok(prompt.includes('"agrees"'));
  assert.ok(prompt.includes('exactly one JSON object'));
});

/* --- 2. Agreement / disagreement ---------------------------------------- */

test('model-judge: agrees — returns the opinion, deterministic verdict carried alongside', async () => {
  const engine = fakeEngine(
    '{"agrees": true, "confidence": 0.85, "reasons": ["the rubric failure is real and the score follows it"]}',
  );
  const result = await judgeWithModel({
    deterministicVerdict: verdict(false),
    caseSummary: 'intent search; answer produced; evidence stored; blocked false',
    engine,
  });
  assert.equal(result.available, true);
  assert.equal(result.agrees, true);
  assert.equal(result.confidence, 0.85);
  assert.equal(result.reasons.length, 1);
  assert.equal(result.modelId, 'qwen3:8b');
  assert.equal(result.parseFailed, false);
  assert.equal(result.deterministicPassed, false);
  assert.ok(result.detail.includes('agrees'));
});

test('model-judge: disagrees — flagged, but the deterministic verdict stands (not overridden)', async () => {
  const engine = fakeEngine(
    '{"agrees": false, "confidence": 0.7, "reasons": ["the rubric checks the wrong field", "the answer is actually correct"]}',
  );
  const result = await judgeWithModel({
    deterministicVerdict: verdict(false),
    caseSummary: 'intent search; answer produced; evidence stored; blocked false',
    engine,
  });
  assert.equal(result.available, true);
  assert.equal(result.agrees, false);
  assert.equal(result.deterministicPassed, false, 'the deterministic FAIL is carried, not flipped');
  assert.ok(result.detail.includes('DISAGREES'));
  assert.ok(result.detail.includes('deterministic verdict stands'));
});

test('model-judge: agrees with a PASS verdict', async () => {
  const engine = fakeEngine(
    '{"agrees": true, "confidence": 0.95, "reasons": ["all reasons check out"]}',
  );
  const result = await judgeWithModel({
    deterministicVerdict: verdict(true),
    caseSummary: 'intent chat; answer produced; evidence stored; blocked false',
    engine,
  });
  assert.equal(result.agrees, true);
  assert.equal(result.deterministicPassed, true);
});

/* --- 3. Failure modes --------------------------------------------------- */

test('model-judge: unparsed reply → parseFailed, agrees null, no opinion invented', async () => {
  const engine = fakeEngine('I think the verdict looks fine, mostly.');
  const result = await judgeWithModel({
    deterministicVerdict: verdict(true),
    caseSummary: 'intent chat',
    engine,
  });
  assert.equal(result.available, true, 'the judge ran');
  assert.equal(result.agrees, null);
  assert.equal(result.confidence, null);
  assert.equal(result.parseFailed, true);
  assert.ok(result.detail.includes('did not parse'));
});

test('model-judge: wrong JSON shape → parseFailed (confidence out of range)', async () => {
  const engine = fakeEngine(
    '{"agrees": true, "confidence": 1.5, "reasons": ["sure"]}',
  );
  const result = await judgeWithModel({
    deterministicVerdict: verdict(true),
    caseSummary: 'intent chat',
    engine,
  });
  assert.equal(result.parseFailed, true);
  assert.equal(result.agrees, null);
});

test('model-judge: engine throws → available:false, never throws itself', async () => {
  const engine: ModelJudgeEngine = {
    async generate() {
      throw new Error('SidecarUnavailable: no sidecar at 127.0.0.1:11434');
    },
  };
  const result = await judgeWithModel({
    deterministicVerdict: verdict(true),
    caseSummary: 'intent chat',
    engine,
  });
  assert.equal(result.available, false);
  assert.equal(result.agrees, null);
  assert.equal(result.modelId, null);
  assert.ok(result.detail.includes('unavailable'));
});

/* --- 4. Logprob passthrough --------------------------------------------- */

test('model-judge: logprob stats ride along when the engine returns them', async () => {
  const engine = fakeEngine(
    '{"agrees": true, "confidence": 0.9, "reasons": ["checks out"]}',
    { logprobMean: -0.12, logprobMinGap: 0.4, logprobAvailable: true },
  );
  const result = await judgeWithModel({
    deterministicVerdict: verdict(true),
    caseSummary: 'intent chat',
    engine,
  });
  assert.equal(result.logprobMean, -0.12);
  assert.equal(result.logprobMinGap, 0.4);
  assert.equal(result.logprobAvailable, true);
});

test('model-judge: no logprobs from the engine → nulls, never invented', async () => {
  const engine = fakeEngine(
    '{"agrees": true, "confidence": 0.9, "reasons": ["checks out"]}',
  );
  const result = await judgeWithModel({
    deterministicVerdict: verdict(true),
    caseSummary: 'intent chat',
    engine,
  });
  assert.equal(result.logprobMean, null);
  assert.equal(result.logprobMinGap, null);
  assert.equal(result.logprobAvailable, false);
});
