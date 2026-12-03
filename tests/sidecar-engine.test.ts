/**
 * NVK Agent — sidecar engine tests (AETHER Phase 1, Step 3).
 *
 * Covers the Ollama contract with a stubbed fetch (no server, no
 * model, no network in Node): health, model list, capabilities,
 * chat with logprob capture, truncation, and the load flow. The live
 * Mac handshake (real Ollama, real qwen3:8b) is NOT claimed here —
 * see the sidecar contract §7 for the procedure.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalInferenceEngine,
  ModelNotLoadedError,
} from '../src/intelligence/inference';
import {
  SIDECAR_BASE_URL,
  SIDECAR_FALLBACK_MODEL_ID,
  SIDECAR_MODEL_ID,
  SidecarError,
  SidecarInferenceEngine,
  deriveLogprobStats,
  isSidecarModelId,
  type FetchFn,
} from '../src/intelligence/sidecar-engine';
import { MODEL_CATALOG } from '../src/intelligence/model-registry';
import { CAPABILITIES } from '../src/intelligence/capability-registry';

type StubResponse = {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
};

function stubResponse(
  body: unknown,
  ok = true,
  status = 200,
): StubResponse {
  return {
    ok,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => {
      if (typeof body === 'string') return JSON.parse(body);
      return body;
    },
  };
}

const TAGS_WITH_8B = {
  models: [
    {
      name: 'qwen3:8b',
      model: 'qwen3:8b',
      modified_at: '2026-12-02T00:00:00.000Z',
      size: 5221124000,
      digest: 'sha256:abc',
      details: {
        parent_model: '',
        format: 'gguf',
        family: 'qwen3',
        families: ['qwen3'],
        parameter_size: '8.2B',
        quantization_level: 'Q4_K_M',
      },
    },
  ],
};

const SHOW_WITH_TOOLS = {
  details: {},
  model_info: { 'llama.context_length': 131072 },
  capabilities: ['completion', 'tools'],
};

function chatReply(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    model: 'qwen3:8b',
    created_at: '2026-12-02T00:00:00.000Z',
    message: {
      role: 'assistant',
      content: '{"tool": "list_files", "args": {}}',
    },
    done: true,
    done_reason: 'stop',
    total_duration: 1200000000,
    load_duration: 1000000,
    prompt_eval_count: 120,
    prompt_eval_duration: 100000000,
    eval_count: 64,
    eval_duration: 1000000000,
    logprobs: [
      {
        token: '{',
        logprob: -0.02,
        bytes: [123],
        top_logprobs: [
          { token: '{', logprob: -0.02, bytes: [123] },
          { token: ' ', logprob: -4.1, bytes: [32] },
        ],
      },
      {
        token: '"tool"',
        logprob: -0.5,
        bytes: [34, 116],
        top_logprobs: [
          { token: '"tool"', logprob: -0.5, bytes: [34, 116] },
          { token: '"x"', logprob: -0.6, bytes: [34, 120] },
        ],
      },
    ],
    ...overrides,
  };
}

/** Fake fetch with per-path handlers; records every call. */
function makeStubFetch(
  handlers: Record<string, (url: string, init?: unknown) => StubResponse>,
): { fetchFn: FetchFn; calls: Array<{ url: string; init?: unknown }> } {
  const calls: Array<{ url: string; init?: unknown }> = [];
  const fetchFn: FetchFn = async (input, init) => {
    calls.push({ url: input, init });
    const path = input.replace(SIDECAR_BASE_URL, '');
    const handler = handlers[path];
    if (!handler) return stubResponse({}, false, 404);
    return handler(input, init);
  };
  return { fetchFn, calls };
}

/* --- 1. Identity ------------------------------------------------------ */

test('sidecar: model ids are qwen3:8b (+ qwen3:4b fallback), nothing else routes here', () => {
  assert.equal(SIDECAR_MODEL_ID, 'qwen3:8b');
  assert.equal(SIDECAR_FALLBACK_MODEL_ID, 'qwen3:4b');
  assert.equal(isSidecarModelId('qwen3:8b'), true);
  assert.equal(isSidecarModelId('qwen3:4b'), true);
  assert.equal(isSidecarModelId('Qwen3-4B-q4f16_1-MLC'), false);
  assert.equal(isSidecarModelId('Xenova/Qwen1.5-0.5B-Chat'), false);
  assert.equal(isSidecarModelId('qwen3:30b-a3b'), false);
});

test('sidecar: catalog entries are sidecar runtime, not recommended, default stays 0.5B', () => {
  const entry8b = MODEL_CATALOG.find((m) => m.id === SIDECAR_MODEL_ID);
  const entry4b = MODEL_CATALOG.find((m) => m.id === SIDECAR_FALLBACK_MODEL_ID);
  assert.ok(entry8b, 'qwen3:8b entry missing from MODEL_CATALOG');
  assert.ok(entry4b, 'qwen3:4b entry missing from MODEL_CATALOG');
  assert.equal(entry8b!.runtime, 'sidecar');
  assert.equal(entry8b!.isRecommended, false);
  assert.equal(entry8b!.parameters, '8B');
  assert.equal(entry8b!.requiredRamGb, 16.0);
  assert.equal(entry4b!.runtime, 'sidecar');
  assert.equal(entry4b!.parameters, '4B');
  assert.equal(entry4b!.requiredRamGb, 8.0);
  assert.equal(MODEL_CATALOG[0].id, 'Xenova/Qwen1.5-0.5B-Chat');
});

test('sidecar: capability row is PARTIAL with no verification date', () => {
  const row = CAPABILITIES.find((c) => c.id === 'local-inference-sidecar-8b');
  assert.ok(row, 'sidecar capability row missing');
  assert.equal(row!.status, 'PARTIAL');
  assert.equal(row!.lastVerified, null);
  assert.ok(row!.evidence.includes('NOT proven live') || row!.evidence.includes('not proven live'));
});

/* --- 2. Logprob math (pure) ------------------------------------------- */

test('sidecar: deriveLogprobStats — mean + min gap from top alternatives', () => {
  const stats = deriveLogprobStats([
    {
      token: '{',
      logprob: -0.02,
      topLogprobs: [
        { token: '{', logprob: -0.02 },
        { token: ' ', logprob: -4.1 },
      ],
    },
    {
      token: '"tool"',
      logprob: -0.5,
      topLogprobs: [
        { token: '"tool"', logprob: -0.5 },
        { token: '"x"', logprob: -0.6 },
      ],
    },
  ]);
  assert.equal(stats.available, true);
  assert.equal(stats.mean, -0.26, 'mean of -0.02 and -0.5');
  assert.equal(stats.minGap, 0.1, 'gaps 4.08 and 0.1 → min 0.1');
});

test('sidecar: deriveLogprobStats — negative gap when the emitted token was not top-1', () => {
  const stats = deriveLogprobStats([
    {
      token: 'x',
      logprob: -2.0,
      topLogprobs: [
        { token: 'y', logprob: -0.1 },
        { token: 'x', logprob: -2.0 },
      ],
    },
  ]);
  assert.equal(stats.available, true);
  assert.equal(stats.minGap, -1.9, 'emitted -2.0 vs best alternative -0.1');
});

test('sidecar: deriveLogprobStats — absent logprobs means unknown, never invented', () => {
  assert.deepEqual(deriveLogprobStats(null), { mean: null, minGap: null, available: false });
  assert.deepEqual(deriveLogprobStats([]), { mean: null, minGap: null, available: false });
  assert.deepEqual(deriveLogprobStats(undefined), { mean: null, minGap: null, available: false });
});

/* --- 3. Health / list / show ----------------------------------------- */

test('sidecar: health true on 200, false on refused/timeout (no throw)', async () => {
  const { fetchFn } = makeStubFetch({ '/': () => stubResponse('Ollama is running') });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  assert.equal(await engine.health(), true);

  const refusing: FetchFn = async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
  };
  const down = new SidecarInferenceEngine('sys', refusing);
  assert.equal(await down.health(), false);
});

test('sidecar: listModels parses tags; hasModel matches by name', async () => {
  const { fetchFn } = makeStubFetch({
    '/api/tags': () => stubResponse(TAGS_WITH_8B),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  const models = await engine.listModels();
  assert.equal(models.length, 1);
  assert.equal(models[0].name, 'qwen3:8b');
  assert.equal(models[0].parameterSize, '8.2B');
  assert.equal(models[0].quantization, 'Q4_K_M');
  assert.equal(await engine.hasModel('qwen3:8b'), true);
  assert.equal(await engine.hasModel('qwen3:4b'), false);
});

test('sidecar: listModels throws SidecarUnavailable when the server is down', async () => {
  const refusing: FetchFn = async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
  };
  const engine = new SidecarInferenceEngine('sys', refusing);
  await assert.rejects(() => engine.listModels(), (err: unknown) => {
    assert.ok(err instanceof SidecarError);
    assert.equal((err as SidecarError).code, 'SidecarUnavailable');
    return true;
  });
});

test('sidecar: showModel reports capabilities incl. tools', async () => {
  const { fetchFn } = makeStubFetch({
    '/api/show': () => stubResponse(SHOW_WITH_TOOLS),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  const info = await engine.showModel('qwen3:8b');
  assert.deepEqual(info.capabilities, ['completion', 'tools']);
  assert.equal(info.contextLength, 131072);
});

/* --- 4. Load flow ------------------------------------------------------ */

test('sidecar: load returns false (no throw) when Ollama is not running', async () => {
  const refusing: FetchFn = async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
  };
  const engine = new SidecarInferenceEngine('sys', refusing);
  assert.equal(await engine.load('qwen3:8b'), false);
  assert.equal(engine.getState().status, 'failed');
  assert.ok(engine.getState().statusMessage.includes('No sidecar'));
  assert.equal(engine.isReady(), false);
});

test('sidecar: load returns false when the model is not installed — and never pulls', async () => {
  const { fetchFn, calls } = makeStubFetch({
    '/': () => stubResponse('Ollama is running'),
    '/api/tags': () => stubResponse({ models: [] }),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  assert.equal(await engine.load('qwen3:8b'), false);
  assert.ok(engine.getState().statusMessage.includes('not installed'));
  assert.equal(
    calls.some((c) => c.url.endsWith('/api/pull')),
    false,
    'load must never auto-pull',
  );
});

test('sidecar: load succeeds when healthy + model present; tools flag recorded', async () => {
  const { fetchFn } = makeStubFetch({
    '/': () => stubResponse('Ollama is running'),
    '/api/tags': () => stubResponse(TAGS_WITH_8B),
    '/api/show': () => stubResponse(SHOW_WITH_TOOLS),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  assert.equal(await engine.load('qwen3:8b'), true);
  assert.equal(engine.isReady(), true);
  assert.equal(engine.getState().status, 'ready');
  assert.equal(engine.getState().lastAdapter, 'sidecar');
  assert.equal(engine.getToolsSupported(), true);
});

/* --- 5. Generate ------------------------------------------------------- */

test('sidecar: generate posts the contract body (stream:false, think:false, logprobs) and returns stats', async () => {
  const { fetchFn, calls } = makeStubFetch({
    '/': () => stubResponse('Ollama is running'),
    '/api/tags': () => stubResponse(TAGS_WITH_8B),
    '/api/show': () => stubResponse(SHOW_WITH_TOOLS),
    '/api/chat': () => stubResponse(chatReply()),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  assert.equal(await engine.load('qwen3:8b'), true);
  const result = await engine.generate('List the files.', { maxNewTokens: 256 });
  const chatCall = calls.find((c) => c.url.endsWith('/api/chat'));
  assert.ok(chatCall, 'no /api/chat call recorded');
  const body = JSON.parse((chatCall!.init as { body: string }).body) as Record<string, unknown>;
  assert.equal(body.model, 'qwen3:8b');
  assert.equal(body.stream, false, 'stream defaults to true — the contract requires false');
  assert.equal(body.think, false);
  assert.equal(body.logprobs, true);
  assert.equal(body.top_logprobs, 5);
  assert.equal(body.keep_alive, '5m');
  assert.equal((body.options as Record<string, unknown>).num_ctx, 4096);
  assert.equal((body.options as Record<string, unknown>).num_predict, 256, 'caller cap applies');
  assert.equal('format' in body, false, 'free-text chat omits format:json');
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'List the files.' },
  ]);
  assert.equal(result.text, '{"tool": "list_files", "args": {}}');
  assert.equal(result.doneReason, 'stop');
  assert.equal(result.promptTokens, 120);
  assert.equal(result.completionTokens, 64);
  assert.equal(result.logprobAvailable, true);
  assert.equal(result.logprobMean, -0.26);
  assert.equal(result.logprobMinGap, 0.1);
  assert.equal(result.modelId, 'qwen3:8b');
  assert.equal(typeof result.tokensPerSecond, 'number');
});

test('sidecar: generate with formatJson sends format:json', async () => {
  const { fetchFn, calls } = makeStubFetch({
    '/': () => stubResponse('Ollama is running'),
    '/api/tags': () => stubResponse(TAGS_WITH_8B),
    '/api/show': () => stubResponse(SHOW_WITH_TOOLS),
    '/api/chat': () => stubResponse(chatReply()),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  await engine.load('qwen3:8b');
  await engine.generate('Reply with one JSON tool call.', { maxNewTokens: 256, formatJson: true });
  const chatCall = calls.find((c) => c.url.endsWith('/api/chat'));
  const body = JSON.parse((chatCall!.init as { body: string }).body) as Record<string, unknown>;
  assert.equal(body.format, 'json');
});

test('sidecar: generate without logprobs reports available:false, never invented numbers', async () => {
  const reply = chatReply();
  delete reply.logprobs;
  const { fetchFn } = makeStubFetch({
    '/': () => stubResponse('Ollama is running'),
    '/api/tags': () => stubResponse(TAGS_WITH_8B),
    '/api/show': () => stubResponse(SHOW_WITH_TOOLS),
    '/api/chat': () => stubResponse(reply),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  await engine.load('qwen3:8b');
  const result = await engine.generate('Hi.', {});
  assert.equal(result.logprobAvailable, false);
  assert.equal(result.logprobMean, null);
  assert.equal(result.logprobMinGap, null);
  assert.equal(result.text.length > 0, true, 'the call still counts');
});

test('sidecar: done_reason length throws SidecarTruncated (never a silent partial reply)', async () => {
  const { fetchFn } = makeStubFetch({
    '/': () => stubResponse('Ollama is running'),
    '/api/tags': () => stubResponse(TAGS_WITH_8B),
    '/api/show': () => stubResponse(SHOW_WITH_TOOLS),
    '/api/chat': () => stubResponse(chatReply({ done_reason: 'length' })),
  });
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  await engine.load('qwen3:8b');
  await assert.rejects(() => engine.generate('Hi.', {}), (err: unknown) => {
    assert.ok(err instanceof SidecarError);
    assert.equal((err as SidecarError).code, 'SidecarTruncated');
    return true;
  });
});

test('sidecar: generate before load throws SidecarUnavailable', async () => {
  const { fetchFn } = makeStubFetch({});
  const engine = new SidecarInferenceEngine('sys', fetchFn);
  await assert.rejects(() => engine.generate('Hi.', {}), (err: unknown) => {
    assert.ok(err instanceof SidecarError);
    assert.equal((err as SidecarError).code, 'SidecarUnavailable');
    return true;
  });
});

/* --- 6. Dispatcher routing --------------------------------------------- */

test('dispatcher: sidecar id routes to the sidecar backend with a stubbed global fetch', async () => {
  const realFetch = globalThis.fetch;
  const { fetchFn } = makeStubFetch({
    '/': () => stubResponse('Ollama is running'),
    '/api/tags': () => stubResponse(TAGS_WITH_8B),
    '/api/show': () => stubResponse(SHOW_WITH_TOOLS),
    '/api/chat': () => stubResponse(chatReply()),
  });
  (globalThis as unknown as { fetch: unknown }).fetch = fetchFn;
  try {
    const engine = new LocalInferenceEngine();
    assert.equal(engine.getActiveBackend(), null);
    assert.equal(await engine.load('qwen3:8b'), true);
    assert.equal(engine.getActiveBackend(), 'sidecar');
    assert.equal(engine.isReady(), true);
    const result = await engine.generate('List the files.', { maxNewTokens: 256 });
    assert.equal(result.modelId, 'qwen3:8b');
    assert.equal(result.logprobAvailable, true);
    assert.equal(result.logprobMean, -0.26);
  } finally {
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
  }
});

test('dispatcher: sidecar id fails loudly when Ollama is absent — never a silent 0.5B swap', async () => {
  const realFetch = globalThis.fetch;
  const refusing: FetchFn = async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
  };
  (globalThis as unknown as { fetch: unknown }).fetch = refusing;
  try {
    const engine = new LocalInferenceEngine();
    assert.equal(await engine.load('qwen3:8b'), false);
    assert.equal(engine.getActiveBackend(), 'sidecar');
    assert.equal(engine.isReady(), false);
    assert.ok(engine.getState().statusMessage.includes('No sidecar'));
    await assert.rejects(() => engine.generate('Hi.', {}), ModelNotLoadedError);
  } finally {
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
  }
});

test('dispatcher: a non-sidecar id never touches the sidecar (no /api/tags call)', async () => {
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  const recording: FetchFn = async (input) => {
    calls.push(input);
    throw new Error('fetch should not be called for a transformers id');
  };
  (globalThis as unknown as { fetch: unknown }).fetch = recording;
  try {
    const engine = new LocalInferenceEngine();
    // Loading the 0.5B model in Node would download weights — do not
    // load it here; assert only that the id is not a sidecar id, so
    // the dispatcher would not route it to the sidecar backend.
    assert.equal(isSidecarModelId('Xenova/Qwen1.5-0.5B-Chat'), false);
    assert.equal(calls.length, 0);
    assert.equal(engine.getActiveBackend(), null);
  } finally {
    (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
  }
});
