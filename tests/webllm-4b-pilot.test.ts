/**
 * NVK Agent — WebLLM 4B pilot tests (AETHER Phase 1, Step 2).
 *
 * Covers the pure logic + the engine dispatch with a fake WebLLM
 * engine (no WebGPU, no download, no real model in Node). The live
 * desktop measurement (decode tok/s, parse rate on the 20-task set)
 * happens in the browser pilot (?pilot=webllm-4b) and is recorded in
 * aether-webllm-4b-pilot-2026-12-02.md — these tests do NOT claim it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalInferenceEngine,
  ModelNotLoadedError,
} from '../src/intelligence/inference';
import {
  WEBLLM_MODEL_ID,
  extractToolCallJSON,
  isWebGPUAvailable,
  isWebLLMEligible,
  isWebLLMModelId,
  parseToolCall,
  stripThinkBlocks,
  WebLLMInferenceEngine,
  type MLCEngineLike,
} from '../src/intelligence/webllm-engine';
import {
  PILOT_TASKS,
  buildPilotPrompt,
  evaluatePilotReply,
  runPilotTasks,
} from '../src/intelligence/webllm-pilot';
import { MODEL_CATALOG } from '../src/intelligence/model-registry';
import { CAPABILITIES } from '../src/intelligence/capability-registry';
import { integrityCheck } from '../src/intelligence/diagnostics';

/* --- 1. Model identity + eligibility ----------------------------------- */

test('webllm: model id is Qwen3-4B-q4f16_1-MLC, nothing else routes to WebLLM', () => {
  assert.equal(WEBLLM_MODEL_ID, 'Qwen3-4B-q4f16_1-MLC');
  assert.equal(isWebLLMModelId('Qwen3-4B-q4f16_1-MLC'), true);
  assert.equal(isWebLLMModelId('Xenova/Qwen1.5-0.5B-Chat'), false);
  assert.equal(isWebLLMModelId('Qwen3-8B-q4f16_1-MLC'), false);
});

test('webllm: WebGPU is absent in Node; eligibility is a pure AND', () => {
  assert.equal(isWebGPUAvailable(), false);
  assert.equal(isWebLLMEligible(true, false), true);
  assert.equal(isWebLLMEligible(false, false), false);
  assert.equal(isWebLLMEligible(true, true), false);
  assert.equal(isWebLLMEligible(false, true), false);
});

test('webllm: 4B catalog entry is webgpu, not recommended, default stays 0.5B', () => {
  const entry = MODEL_CATALOG.find((m) => m.id === WEBLLM_MODEL_ID);
  assert.ok(entry, '4B entry missing from MODEL_CATALOG');
  assert.equal(entry!.runtime, 'webgpu');
  assert.equal(entry!.isRecommended, false);
  assert.equal(entry!.parameters, '4B');
  assert.equal(MODEL_CATALOG[0].id, 'Xenova/Qwen1.5-0.5B-Chat');
  assert.match(entry!.description, /UNMEASURED/);
});

/* --- 2. Think-block stripping + tool-call parsing ----------------------- */

test('webllm: stripThinkBlocks removes closed and dangling think blocks', () => {
  assert.equal(
    stripThinkBlocks('<think>reasoning here</think>{"tool": "list_files", "args": {}}'),
    '{"tool": "list_files", "args": {}}',
  );
  assert.equal(
    stripThinkBlocks('{"tool": "list_files", "args": {}}<think>trailing'),
    '{"tool": "list_files", "args": {}}',
  );
  assert.equal(stripThinkBlocks('plain text, no think'), 'plain text, no think');
});

test('webllm: extractToolCallJSON parses bare, embedded, and rejects junk', () => {
  const bare = extractToolCallJSON('{"tool": "list_files", "args": {"path": "src"}}');
  assert.equal(bare.ok, true);
  assert.equal((bare.value as any).tool, 'list_files');
  const embedded = extractToolCallJSON(
    'Here is the call: {"tool": "read_file", "args": {"path": "package.json"}} done.',
  );
  assert.equal(embedded.ok, true);
  assert.equal((embedded.value as any).tool, 'read_file');
  assert.equal(extractToolCallJSON('no json here').ok, false);
  assert.equal(extractToolCallJSON('{"tool": "x", ').ok, false);
  // Strict mode: two objects fail — the model did not follow the
  // single-call instruction.
  const two = extractToolCallJSON(
    '{"tool": "list_files", "args": {}} {"tool": "read_file", "args": {}}',
    { strictSingle: true },
  );
  assert.equal(two.ok, false);
  const twoLoose = extractToolCallJSON(
    '{"tool": "list_files", "args": {}} {"tool": "read_file", "args": {}}',
  );
  assert.equal(twoLoose.ok, true);
});

test('webllm: parseToolCall enforces allowed tools + object args', () => {
  assert.deepEqual(
    parseToolCall('{"tool": "list_files", "args": {"path": "src"}}'),
    { ok: true, tool: 'list_files', args: { path: 'src' } },
  );
  assert.equal(
    parseToolCall('{"tool": "delete_everything", "args": {}}').ok,
    false,
  );
  assert.equal(
    parseToolCall('{"tool": "list_files", "args": "src"}').ok,
    false,
  );
  assert.equal(parseToolCall('{"tool": "list_files"}').ok, false);
  assert.equal(
    parseToolCall('<think>hmm</think>{"tool": "run_command", "args": {"command": "ls"}}').ok,
    true,
  );
});

/* --- 3. Pilot task set + runner (fake engine) --------------------------- */

test('webllm: pilot task set is 20 tasks, one JSON-only prompt each', () => {
  assert.equal(PILOT_TASKS.length, 20);
  const ids = new Set(PILOT_TASKS.map((t) => t.id));
  assert.equal(ids.size, 20);
  for (const task of PILOT_TASKS) {
    assert.match(buildPilotPrompt(task), /exactly one JSON object/);
    assert.ok(['list_files', 'read_file', 'run_command', 'write_file'].includes(task.expectTool));
  }
  // The multi-call trap (T18) and the JSON-in-JSON escape (T19) exist.
  assert.equal(PILOT_TASKS.find((t) => t.id === 'T18')!.expectTool, 'list_files');
  assert.equal(PILOT_TASKS.find((t) => t.id === 'T19')!.expectTool, 'write_file');
});

test('webllm: evaluatePilotReply scores valid calls and rejects the rest', () => {
  assert.deepEqual(
    evaluatePilotReply('{"tool": "list_files", "args": {"path": "src"}}'),
    { ok: true, tool: 'list_files' },
  );
  assert.equal(evaluatePilotReply('Sure, here it is: {"tool": "list_files", "args": {}}').ok, true);
  assert.equal(evaluatePilotReply('I will list the files for you.').ok, false);
  assert.equal(
    evaluatePilotReply('{"tool": "list_files", "args": {}} {"tool": "read_file", "args": {}}').ok,
    false,
  );
});

function fakePilotEngine(replies: string[]) {
  let i = 0;
  return {
    isReady: () => true,
    generate: async () => {
      const text = replies[i++ % replies.length];
      return { text, tokensPerSecond: 42.5, elapsedMs: 100 };
    },
  };
}

test('webllm: runPilotTasks scores a fake engine end to end', async () => {
  const engine = fakePilotEngine([
    '{"tool": "list_files", "args": {"path": "src"}}',
    'not json at all',
  ]);
  const summary = await runPilotTasks(engine, 'fake', PILOT_TASKS.slice(0, 4), 1234);
  assert.equal(summary.taskCount, 4);
  assert.equal(summary.parsed, 2);
  assert.equal(summary.parseRate, 0.5);
  assert.equal(summary.meanTokensPerSecond, 42.5);
  assert.equal(summary.loadTimeMs, 1234);
  assert.equal(summary.results[0].ok, true);
  assert.equal(summary.results[1].ok, false);
});

test('webllm: runPilotTasks throws when the engine is not ready', async () => {
  const engine = { isReady: () => false, generate: async () => ({ text: '', tokensPerSecond: 0, elapsedMs: 0 }) };
  await assert.rejects(() => runPilotTasks(engine, 'fake'), /not ready/);
});

/* --- 4. WebLLM engine with a fake MLCEngine ----------------------------- */

function fakeCreateEngine(replyText: string, usageTokens = 25): MLCEngineLike {
  return {
    chat: {
      completions: {
        create: async (req: any) => {
          // Thinking must be disabled at request time.
          assert.equal(req.extra_body?.enable_thinking, false);
          assert.equal(req.temperature, 0);
          assert.equal(req.messages[0].role, 'system');
          assert.equal(req.messages[1].role, 'user');
          return {
            choices: [{ message: { content: replyText } }],
            usage: { completion_tokens: usageTokens, prompt_tokens: 10 },
          };
        },
      },
    },
    resetChat: async () => {},
    unload: async () => {},
  };
}

test('webllm: engine generates, strips think blocks, measures tok/s from usage', async () => {
  const engine = new WebLLMInferenceEngine(
    'You are NVK.',
    async () => fakeCreateEngine('<think>deliberate</think>{"tool": "list_files", "args": {}}', 25),
  );
  assert.equal(await engine.load(), true);
  assert.equal(engine.isReady(), true);
  assert.equal(engine.getState().lastAdapter, 'webgpu');
  const result = await engine.generate('List files.', { maxNewTokens: 64 });
  assert.equal(result.text, '{"tool": "list_files", "args": {}}');
  assert.equal(result.modelId, WEBLLM_MODEL_ID);
  assert.ok(result.tokensPerSecond > 0);
  assert.ok(result.elapsedMs >= 0);
  engine.unload();
  assert.equal(engine.isReady(), false);
});

test('webllm: engine generate without load throws, never fakes an answer', async () => {
  const engine = new WebLLMInferenceEngine('You are NVK.', async () => fakeCreateEngine('x'));
  await assert.rejects(() => engine.generate('hi'), /not ready/);
});

test('webllm: engine load failure reports failed, never ready', async () => {
  const engine = new WebLLMInferenceEngine('You are NVK.', async () => {
    throw new Error('WebGPU context lost');
  });
  assert.equal(await engine.load(), false);
  assert.equal(engine.isReady(), false);
  assert.equal(engine.getState().status, 'failed');
  assert.match(engine.getState().statusMessage, /WebGPU context lost/);
});

/* --- 5. Dispatcher: 4B routes to WebLLM, 0.5B stays Transformers -------- */

test('webllm: dispatcher refuses the 4B model where WebGPU is absent', async () => {
  // Node has no navigator.gpu — the 4B load must fail loudly, never
  // silently load the 0.5B model instead.
  const engine = new LocalInferenceEngine();
  assert.equal(await engine.load(WEBLLM_MODEL_ID), false);
  assert.equal(engine.isReady(), false);
  assert.match(engine.getState().statusMessage, /needs WebGPU/);
  assert.equal(engine.getState().activeModelId, null);
});

test('webllm: dispatcher generate without a loaded model still throws', async () => {
  const engine = new LocalInferenceEngine();
  await assert.rejects(() => engine.generate('What is 2+2?'), ModelNotLoadedError);
});

/* --- 6. Capability row + diagnostics honesty ---------------------------- */

test('webllm: capability row exists, PARTIAL, unmeasured, never OPERATIONAL', () => {
  const row = CAPABILITIES.find((c) => c.id === 'local-inference-webllm-4b');
  assert.ok(row, 'capability row missing');
  assert.equal(row!.status, 'PARTIAL');
  assert.equal(row!.lastVerified, null);
  assert.match(row!.evidence, /unmeasured/);
  assert.doesNotMatch(row!.evidence, /retest pending/i);
  // The pinned 0.5B row did not move.
  assert.equal(
    CAPABILITIES.find((c) => c.id === 'local-inference')!.lastVerified,
    '2026-11-22',
  );
});

test('webllm: integrity check is not-wired (not "still running") for WebLLM', () => {
  const check = integrityCheck('ready', null, WEBLLM_MODEL_ID);
  assert.equal(check.result, 'not-wired');
  assert.match(check.detail, /no independent SHA-256 check runs/);
  // Transformers path unchanged: null report still means "still running".
  const old = integrityCheck('ready', null, 'Xenova/Qwen1.5-0.5B-Chat');
  assert.equal(old.result, 'not-wired');
  assert.match(old.detail, /still running/);
});
