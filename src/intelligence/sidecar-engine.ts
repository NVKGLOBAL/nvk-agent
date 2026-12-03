/**
 * NVK Agent — native sidecar engine (AETHER Phase 1, Step 3, 2026-12-02).
 *
 * A third local-inference backend alongside Transformers.js (0.5B) and
 * WebLLM (4B): Qwen3-8B running on the user's own machine under Ollama,
 * reached at http://127.0.0.1:11434 (loopback only, no auth, nothing
 * leaves the device through the sidecar).
 *
 * Implements the contract in
 * ~/workspace/nvk-unified/aether-phase1/aether-phase1-sidecar-contract-2026-12-02.md
 * (v1.0 — defined from the published Ollama API, NOT proven live on
 * hardware: no Ollama server exists in this environment and no Mac has
 * run the handshake; see §7 of the contract for the procedure).
 *
 * Load-bearing contract points (do not "simplify" from memory):
 *   - POST /api/chat needs stream:false — stream DEFAULTS to true and
 *     returns NDJSON, not JSON, without it.
 *   - format:"json" is sent ONLY when the caller asks for JSON
 *     (formatJson:true) — the chat pipeline asks for free text, and a
 *     JSON constraint there would break normal chat.
 *   - Logprobs come ONLY from native /api/chat. The OpenAI-compatible
 *     /v1/chat/completions route does NOT support logprobs — this engine
 *     never calls /v1/*.
 *   - think:false always (Qwen3 hybrid thinking OFF for reflex calls).
 *   - No auto-pull: load() fails with SidecarModelMissing when the tag
 *     is absent from /api/tags. pullModel() exists for an explicit UI
 *     tap only; nothing in this file calls it automatically.
 *   - A missing sidecar is a normal machine, not an error to toast:
 *     load() returns false with a plain status message; the caller
 *     falls back to the gateway path.
 *
 * Honesty rules, same as the other engines:
 *   - No model loads silently as another model. A sidecar id routes
 *     here; anything else fails loudly in the dispatcher.
 *   - tok/s is measured from eval_count + wall time, never a vendor
 *     claim. When eval_count is missing, the word-estimate fallback is
 *     used (same formula as inference.ts) and the number stays an
 *     estimate.
 *   - logprobMean / logprobMinGap are computed from the response's
 *     logprobs[] when present. When absent, logprobAvailable is false
 *     and both are null — confidence unknown, never invented. No
 *     logprob threshold exists anywhere in this file (none is
 *     calibrated — see §4 of the contract).
 */

import type {
  EngineState,
  GenerateOptions,
  GenerateResult,
} from './inference';

/** Loopback only. Never 0.0.0.0, never LAN, never a remote URL. */
export const SIDECAR_BASE_URL = 'http://127.0.0.1:11434';
/** Reference model: Qwen3-8B on a 16 GB Mac (~5.0 GB Q4_K_M). */
export const SIDECAR_MODEL_ID = 'qwen3:8b';
/** Fallback model: Qwen3-4B on an 8 GB Mac (~2.5 GB Q4_K_M). */
export const SIDECAR_FALLBACK_MODEL_ID = 'qwen3:4b';
/** Health check budget, ms (contract §2). */
export const SIDECAR_HEALTH_TIMEOUT_MS = 2000;
/** Chat call budget, ms (contract §2 — matches the harness LLM timeout). */
export const SIDECAR_CHAT_TIMEOUT_MS = 90000;
/** Context window for a Tier 1 call, tokens (contract §3.5). */
export const SIDECAR_NUM_CTX = 4096;
/** Max new tokens for a Tier 1 call (contract §3.5). */
export const SIDECAR_NUM_PREDICT = 1024;
/** Fixed sampling for Tier 1 reflex calls (contract §3.5). */
export const SIDECAR_TEMPERATURE = 0.2;
export const SIDECAR_SEED = 42;
/** Top alternatives requested per token (contract §3.5). */
export const SIDECAR_TOP_LOGPROBS = 5;

export function isSidecarModelId(modelId: string): boolean {
  return modelId === SIDECAR_MODEL_ID || modelId === SIDECAR_FALLBACK_MODEL_ID;
}

/** Closed error taxonomy (contract §5). */
export type SidecarErrorCode =
  | 'SidecarUnavailable'
  | 'SidecarModelMissing'
  | 'SidecarToolsUnsupported'
  | 'SidecarTruncated';

export class SidecarError extends Error {
  code: SidecarErrorCode;
  constructor(code: SidecarErrorCode, message: string) {
    super(message);
    this.name = 'SidecarError';
    this.code = code;
  }
}

export interface SidecarModelInfo {
  name: string;
  size: number;
  parameterSize: string;
  quantization: string;
}

export interface SidecarLogprobToken {
  token: string;
  logprob: number;
  topLogprobs: Array<{ token: string; logprob: number }>;
}

export interface SidecarGenerateResult extends GenerateResult {
  /** done_reason from the sidecar: 'stop' for a complete reply. */
  doneReason: string;
  promptTokens: number;
  completionTokens: number;
  /** Mean logprob over the emitted tokens. Null when logprobs absent. */
  logprobMean: number | null;
  /** Smallest emitted-vs-best-alternative gap. Null when uncomputable. */
  logprobMinGap: number | null;
  /** False when the response carries no logprobs[] — unknown, not zero. */
  logprobAvailable: boolean;
}

export interface SidecarGenerateOptions extends GenerateOptions {
  /**
   * Constrain the reply to JSON (format:"json"). True for tool-call
   * replies and the model judge; false (default) for free-text chat.
   */
  formatJson?: boolean;
}

/** Minimal fetch surface this engine uses (global fetch satisfies it). */
export type FetchFn = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

export const defaultFetch: FetchFn = (input, init) =>
  fetch(input, init) as unknown as ReturnType<FetchFn>;

function idleState(): EngineState {
  return {
    status: 'idle',
    activeModelId: null,
    progress: 0,
    statusMessage: 'No model loaded.',
    lastTokensPerSecond: null,
    lastGenerationMs: null,
    lastAdapter: null,
    cachedBeforeLoad: null,
    downloadedThisLoad: null,
    expectedDownloadBytes: null,
    downloadedBytesEstimate: null,
    lastIntegrity: null,
  };
}

/**
 * Mean logprob over the emitted tokens, and the smallest gap between
 * an emitted token's logprob and the best alternative's logprob at
 * that position. Pure — computed client-side from the response's
 * logprobs[] (contract §4). Returns nulls when the array is absent
 * or empty; a token without usable top_logprobs is skipped, never
 * invented. The gap is negative when the emitted token was not the
 * model's top choice at that position (the model was torn, or wrong).
 */
export function deriveLogprobStats(
  logprobs: SidecarLogprobToken[] | null | undefined,
): { mean: number | null; minGap: number | null; available: boolean } {
  if (!logprobs || logprobs.length === 0) {
    return { mean: null, minGap: null, available: false };
  }
  const probs = logprobs.filter(
    (t) => typeof t.logprob === 'number' && Number.isFinite(t.logprob),
  );
  if (probs.length === 0) return { mean: null, minGap: null, available: false };
  const mean =
    Math.round((probs.reduce((s, t) => s + t.logprob, 0) / probs.length) * 1000) / 1000;
  let minGap: number | null = null;
  for (const t of probs) {
    const alts = (t.topLogprobs ?? []).filter(
      (a) => typeof a.logprob === 'number' && Number.isFinite(a.logprob) && a.token !== t.token,
    );
    if (alts.length === 0) continue;
    const bestAlt = Math.max(...alts.map((a) => a.logprob));
    const gap = Math.round((t.logprob - bestAlt) * 1000) / 1000;
    minGap = minGap === null ? gap : Math.min(minGap, gap);
  }
  return { mean, minGap, available: true };
}

/**
 * Native sidecar engine. Same load/generate/isReady surface as the
 * WebLLM engine so the dispatcher in inference.ts can route to it
 * without the call sites changing. The system prompt is injected
 * (never imported from inference.ts — that would be a runtime import
 * cycle). The fetch implementation is injected for tests; the
 * default is the global fetch.
 */
export class SidecarInferenceEngine {
  private activeModelId: string | null = null;
  private toolsSupported: boolean | null = null;
  private state: EngineState = idleState();
  private listeners = new Set<() => void>();
  private loading: Promise<boolean> | null = null;

  constructor(
    private systemPrompt: string,
    private fetchImpl: FetchFn = defaultFetch,
    private baseUrl: string = SIDECAR_BASE_URL,
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify() {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        /* listener errors never break the engine */
      }
    });
  }

  getState(): EngineState {
    return { ...this.state };
  }

  isReady(): boolean {
    return this.state.status === 'ready' && this.activeModelId !== null;
  }

  /**
   * Whether the loaded model advertises the "tools" capability
   * (POST /api/show). Null until a load runs. Informational: this
   * engine never sends native tool calls (it emits JSON text), so an
   * unsupported-tools model still generates plain text and JSON.
   */
  getToolsSupported(): boolean | null {
    return this.toolsSupported;
  }

  private async fetchWithTimeout(
    path: string,
    init: { method?: string; body?: string },
    timeoutMs: number,
  ): Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /** GET / — 200 within 2 s, or SidecarUnavailable. */
  async health(): Promise<boolean> {
    try {
      const res = await this.fetchWithTimeout('/', { method: 'GET' }, SIDECAR_HEALTH_TIMEOUT_MS);
      return res.ok;
    } catch {
      return false;
    }
  }

  /** GET /api/tags — model inventory. Throws SidecarUnavailable on failure. */
  async listModels(): Promise<SidecarModelInfo[]> {
    let res;
    try {
      res = await this.fetchWithTimeout(
        '/api/tags',
        { method: 'GET' },
        SIDECAR_HEALTH_TIMEOUT_MS,
      );
    } catch (err) {
      throw new SidecarError(
        'SidecarUnavailable',
        `Sidecar did not answer ${this.baseUrl}/api/tags: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      throw new SidecarError(
        'SidecarUnavailable',
        `Sidecar answered /api/tags with HTTP ${res.status} (expected 200).`,
      );
    }
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new SidecarError('SidecarUnavailable', 'Sidecar /api/tags did not return JSON.');
    }
    const models = (data as { models?: unknown })?.models;
    if (!Array.isArray(models)) return [];
    return models
      .filter((m): m is Record<string, unknown> => !!m && typeof m === 'object')
      .map((m) => ({
        name: typeof m.name === 'string' ? m.name : '',
        size: typeof m.size === 'number' ? m.size : 0,
        parameterSize:
          typeof (m.details as Record<string, unknown> | undefined)?.parameter_size === 'string'
            ? String((m.details as Record<string, unknown>).parameter_size)
            : '',
        quantization:
          typeof (m.details as Record<string, unknown> | undefined)?.quantization_level ===
          'string'
            ? String((m.details as Record<string, unknown>).quantization_level)
            : '',
      }))
      .filter((m) => m.name.length > 0);
  }

  /** True when the tag is installed (listModels + name match). */
  async hasModel(tag: string): Promise<boolean> {
    const models = await this.listModels();
    return models.some((m) => m.name === tag);
  }

  /**
   * POST /api/show — capabilities incl. "tools". Throws
   * SidecarUnavailable on failure; a missing capabilities field is
   * read as "tools unsupported", never assumed.
   */
  async showModel(
    tag: string,
  ): Promise<{ capabilities: string[]; contextLength: number }> {
    let res;
    try {
      res = await this.fetchWithTimeout(
        '/api/show',
        { method: 'POST', body: JSON.stringify({ model: tag }) },
        SIDECAR_HEALTH_TIMEOUT_MS,
      );
    } catch (err) {
      throw new SidecarError(
        'SidecarUnavailable',
        `Sidecar did not answer ${this.baseUrl}/api/show: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      throw new SidecarError(
        'SidecarUnavailable',
        `Sidecar answered /api/show with HTTP ${res.status} (expected 200).`,
      );
    }
    const data = (await res.json()) as {
      capabilities?: unknown;
      model_info?: Record<string, unknown>;
    };
    const capabilities = Array.isArray(data?.capabilities)
      ? data.capabilities.filter((c): c is string => typeof c === 'string')
      : [];
    const contextLength =
      typeof data?.model_info?.['llama.context_length'] === 'number'
        ? (data.model_info['llama.context_length'] as number)
        : 0;
    return { capabilities, contextLength };
  }

  /**
   * POST /api/pull — explicit user action ONLY. Nothing in this file
   * calls it automatically; load() never pulls. A pull is a multi-GB
   * download and is always the user's tap.
   */
  async pullModel(tag: string): Promise<void> {
    let res;
    try {
      res = await this.fetchWithTimeout(
        '/api/pull',
        { method: 'POST', body: JSON.stringify({ model: tag, stream: false }) },
        SIDECAR_CHAT_TIMEOUT_MS,
      );
    } catch (err) {
      throw new SidecarError(
        'SidecarUnavailable',
        `Sidecar did not answer ${this.baseUrl}/api/pull: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      throw new SidecarError(
        'SidecarUnavailable',
        `Sidecar answered /api/pull with HTTP ${res.status} (expected 200).`,
      );
    }
  }

  async load(
    modelId: string = SIDECAR_MODEL_ID,
    onProgress?: (p: { progress: number; status: string; file?: string }) => void,
  ): Promise<boolean> {
    if (this.activeModelId === modelId && this.state.status === 'ready') {
      this.state = {
        ...this.state,
        status: 'ready',
        statusMessage: `${modelId} ready (SIDECAR).`,
      };
      this.notify();
      return true;
    }
    if (this.loading) return this.loading;
    this.loading = this.doLoad(modelId, onProgress);
    try {
      return await this.loading;
    } finally {
      this.loading = null;
    }
  }

  private async doLoad(
    modelId: string,
    onProgress?: (p: { progress: number; status: string; file?: string }) => void,
  ): Promise<boolean> {
    this.activeModelId = modelId;
    this.toolsSupported = null;
    this.state = {
      ...this.state,
      status: 'downloading',
      activeModelId: modelId,
      progress: 0,
      cachedBeforeLoad: null,
      downloadedThisLoad: null,
      expectedDownloadBytes: null,
      downloadedBytesEstimate: null,
      lastIntegrity: null,
      statusMessage: `Checking for the sidecar at ${this.baseUrl}…`,
    };
    this.notify();
    onProgress?.({ progress: 0, status: this.state.statusMessage });
    try {
      // 1. Health — a missing sidecar is a normal machine, not an
      // error to toast: return false with a plain message.
      if (!(await this.health())) {
        this.state = {
          ...this.state,
          status: 'failed',
          progress: 0,
          statusMessage:
            `No sidecar at ${this.baseUrl} — Ollama is not running on this machine. The gateway answers instead; start Ollama (ollama serve) and retry to use the local 8B model.`,
        };
        this.notify();
        return false;
      }
      // 2. Model presence — never auto-pull.
      if (!(await this.hasModel(modelId))) {
        this.state = {
          ...this.state,
          status: 'failed',
          progress: 0,
          statusMessage:
            `Sidecar is running but the model ${modelId} is not installed (ollama pull ${modelId} on this machine). The gateway answers instead; nothing was downloaded.`,
        };
        this.notify();
        return false;
      }
      // 3. Capabilities — informational (this engine emits JSON text,
      // never native tool calls), so an unsupported-tools model still
      // loads; the flag is recorded, not a blocker.
      try {
        const info = await this.showModel(modelId);
        this.toolsSupported = info.capabilities.includes('tools');
      } catch {
        this.toolsSupported = null;
      }
      this.state = {
        ...this.state,
        status: 'ready',
        progress: 100,
        statusMessage: `${modelId} ready (SIDECAR).`,
        lastAdapter: 'sidecar',
      };
      this.notify();
      onProgress?.({ progress: 100, status: this.state.statusMessage });
      return true;
    } catch (err) {
      // SidecarError from listModels/showModel, or an unexpected throw:
      // the load failed honestly, never a silent fallback to another
      // model (the dispatcher owns fallback, this engine only reports).
      this.state = {
        ...this.state,
        status: 'failed',
        progress: 0,
        statusMessage: `Sidecar model failed to load: ${err instanceof Error ? err.message : String(err)}`,
      };
      this.notify();
      return false;
    }
  }

  /**
   * Generate with the loaded model. POST /api/chat, stream:false,
   * think:false, logprobs:true + top_logprobs:5. format:"json" only
   * when options.formatJson is true (tool-call replies, model judge);
   * free-text chat omits it. tok/s is measured from eval_count +
   * wall time; the word estimate is used only when eval_count is
   * missing. done_reason "length" throws SidecarTruncated — the
   * action was too large; shrink and retry, never repeat verbatim.
   */
  async generate(
    prompt: string,
    options: SidecarGenerateOptions = {},
  ): Promise<SidecarGenerateResult> {
    if (!this.activeModelId || this.state.status !== 'ready') {
      throw new SidecarError(
        'SidecarUnavailable',
        'Sidecar engine is not ready — load a sidecar model first.',
      );
    }
    const maxNewTokens = options.maxNewTokens ?? 256;
    this.state = {
      ...this.state,
      status: 'generating',
      statusMessage: 'Generating…',
    };
    this.notify();
    const started =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const body: Record<string, unknown> = {
      model: this.activeModelId,
      messages: [
        { role: 'system', content: this.systemPrompt },
        { role: 'user', content: prompt },
      ],
      options: {
        num_ctx: SIDECAR_NUM_CTX,
        // The caller's cap, bounded by the contract ceiling (1024):
        // the judge asks for 512, the pilot 256, milestone-10 16.
        num_predict: Math.min(maxNewTokens, SIDECAR_NUM_PREDICT),
        temperature: options.temperature ?? SIDECAR_TEMPERATURE,
        seed: SIDECAR_SEED,
      },
      stream: false,
      think: false,
      keep_alive: '5m',
      logprobs: true,
      top_logprobs: SIDECAR_TOP_LOGPROBS,
    };
    if (options.formatJson === true) body.format = 'json';
    let res;
    try {
      res = await this.fetchWithTimeout(
        '/api/chat',
        { method: 'POST', body: JSON.stringify(body) },
        SIDECAR_CHAT_TIMEOUT_MS,
      );
    } catch (err) {
      this.state = {
        ...this.state,
        status: 'failed',
        statusMessage: `Sidecar generation failed: ${err instanceof Error ? err.message : String(err)}`,
      };
      this.notify();
      throw new SidecarError(
        'SidecarUnavailable',
        `Sidecar did not answer /api/chat: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    try {
      if (!res.ok) {
        throw new SidecarError(
          'SidecarUnavailable',
          `Sidecar answered /api/chat with HTTP ${res.status} (expected 200).`,
        );
      }
      const data = (await res.json()) as {
        message?: { content?: unknown; tool_calls?: unknown };
        done_reason?: unknown;
        prompt_eval_count?: unknown;
        eval_count?: unknown;
        logprobs?: unknown;
      };
      const doneReason =
        typeof data?.done_reason === 'string' ? data.done_reason : 'unknown';
      if (doneReason === 'length') {
        throw new SidecarError(
          'SidecarTruncated',
          'Sidecar reply was cut off at num_predict (done_reason "length") — the action is too large; shrink it and retry, never repeat it verbatim.',
        );
      }
      const text =
        typeof data?.message?.content === 'string' ? data.message.content : '';
      const promptTokens =
        typeof data?.prompt_eval_count === 'number' ? data.prompt_eval_count : 0;
      const completionTokens =
        typeof data?.eval_count === 'number' ? data.eval_count : 0;
      const elapsedMs = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started,
      );
      const tokenCount =
        completionTokens > 0
          ? completionTokens
          : Math.max(1, text.split(/\s+/).filter(Boolean).length);
      const tokensPerSecond = Math.round((tokenCount / (elapsedMs / 1000)) * 10) / 10;
      const rawLogprobs = Array.isArray(data?.logprobs)
        ? (data.logprobs as Array<Record<string, unknown>>)
            .filter((t) => !!t && typeof t === 'object')
            .map((t) => ({
              token: typeof t.token === 'string' ? t.token : '',
              logprob: typeof t.logprob === 'number' ? t.logprob : Number.NaN,
              // Wire shape is snake_case top_logprobs (Ollama API);
              // the stats function reads camelCase topLogprobs.
              topLogprobs: (Array.isArray(t.top_logprobs)
                ? (t.top_logprobs as Array<Record<string, unknown>>)
                : []
              )
                .filter((a) => !!a && typeof a === 'object')
                .map((a) => ({
                  token: typeof a.token === 'string' ? a.token : '',
                  logprob: typeof a.logprob === 'number' ? a.logprob : Number.NaN,
                })),
            }))
        : null;
      const stats = deriveLogprobStats(rawLogprobs);
      this.state = {
        ...this.state,
        status: 'ready',
        statusMessage: `${this.activeModelId} ready (SIDECAR).`,
        lastTokensPerSecond: tokensPerSecond,
        lastGenerationMs: elapsedMs,
      };
      this.notify();
      options.onToken?.(text);
      return {
        text: text.trim(),
        tokensPerSecond,
        elapsedMs,
        modelId: this.activeModelId,
        doneReason,
        promptTokens,
        completionTokens,
        logprobMean: stats.mean,
        logprobMinGap: stats.minGap,
        logprobAvailable: stats.available,
      };
    } catch (err) {
      if (err instanceof SidecarError) {
        this.state = {
          ...this.state,
          status: 'failed',
          statusMessage: `Generation failed: ${err.message}`,
        };
        this.notify();
        throw err;
      }
      this.state = {
        ...this.state,
        status: 'failed',
        statusMessage: `Generation failed: ${err instanceof Error ? err.message : String(err)}`,
      };
      this.notify();
      throw err;
    }
  }

  unload(): void {
    // No server call: keep_alive "5m" unloads the model server-side
    // after 5 idle minutes. Local state only.
    this.activeModelId = null;
    this.toolsSupported = null;
    this.state = idleState();
    this.notify();
  }
}
