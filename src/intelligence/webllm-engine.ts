/**
 * NVK Agent — WebLLM 4B engine path (AETHER Phase 1, Step 2, 2026-12-02).
 *
 * A second local-inference backend alongside Transformers.js: Qwen3-4B
 * running in desktop Chrome/Edge via WebGPU (@mlc-ai/web-llm 0.2.89).
 * The 0.5B Transformers.js path stays the default and the phone path —
 * this engine is opt-in (Settings) and desktop-only.
 *
 * Verified in the installed package (do not re-assert from memory):
 *   - WebLLM 0.2.89 has NO cross-origin-isolation requirement: no
 *     SharedArrayBuffer / crossOriginIsolated reference anywhere in the
 *     built lib, so GitHub Pages hosting (no custom headers) is not a
 *     blocker for this engine.
 *   - Qwen3-4B-q4f16_1-MLC is in the prebuilt model list: 3,431.59 MB
 *     VRAM required, context_window_size override 4096, low-resource
 *     mode. Weights ~2.5 GB from the Hugging Face hub at runtime.
 *   - Chat completions support extra_body.enable_thinking (used to turn
 *     Qwen3 thinking OFF — a tool-call reply must be JSON, not a think
 *     block) and return usage.completion_tokens, which is what tok/s is
 *     measured from. Think blocks are ALSO stripped defensively.
 *
 * Honesty rules, same as the Transformers engine:
 *   - No model loads silently as another model. A WebLLM id routes here;
 *     a Transformers id routes to doLoad; anything else fails loudly.
 *   - tok/s is measured from real usage tokens + wall time, never a
 *     vendor claim. When usage is missing, the word-estimate fallback is
 *     used (same formula as inference.ts) and the number stays an
 *     estimate.
 *   - WebLLM manages its own model cache; this engine does NOT run the
 *     transformers.js SHA-256 integrity check, and Diagnostics reports
 *     that as unverified (never "verified", never "still running").
 */

import type {
  EngineState,
  GenerateOptions,
  GenerateResult,
} from './inference';
import type { MLCEngineConfig } from '@mlc-ai/web-llm';

export const WEBLLM_MODEL_ID = 'Qwen3-4B-q4f16_1-MLC';
export const WEBLLM_MODEL_NAME = 'Qwen3 4B Instruct (WebLLM)';
/** Approximate weights download size, MB. Never presented as exact. */
export const WEBLLM_WEIGHTS_MB = 2500;
/** VRAM required, MB — from the prebuilt WebLLM model entry. */
export const WEBLLM_VRAM_REQUIRED_MB = 3431.59;
/** Context window, tokens — context_window_size override in the entry. */
export const WEBLLM_CONTEXT_TOKENS = 4096;

export function isWebLLMModelId(modelId: string): boolean {
  return modelId === WEBLLM_MODEL_ID;
}

/** WebGPU present in this browser. False in Node (no navigator). */
export function isWebGPUAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' && Boolean((navigator as any).gpu)
  );
}

/**
 * Whether the 4B WebLLM model may be offered on this device: WebGPU
 * present AND not a low-memory device. Pure function so the rule is
 * testable without a browser — callers pass the measured inputs.
 */
export function isWebLLMEligible(
  webgpuAvailable: boolean,
  lowMemory: boolean,
): boolean {
  return webgpuAvailable && !lowMemory;
}

/**
 * Strip Qwen3 <think>...</think> blocks (including a dangling unclosed
 * block to end of string). Thinking is also disabled at request time;
 * this is the defensive second layer so a think block can never leak
 * into a tool-call reply or chat text.
 */
export function stripThinkBlocks(text: string): string {
  // Non-greedy closed blocks first, then a dangling opener to the end.
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<think>[\s\S]*$/g, '')
    .trim();
}

/** The tool calls the pilot (and the pipeline) accept. */
export const PILOT_ALLOWED_TOOLS = [
  'list_files',
  'read_file',
  'run_command',
  'write_file',
] as const;

export type PilotTool = (typeof PILOT_ALLOWED_TOOLS)[number];

export interface ToolCallParse {
  ok: boolean;
  tool: string | null;
  args: Record<string, unknown> | null;
}

/**
 * Extract one JSON object from a reply. Accepts bare JSON or JSON
 * embedded in prose; rejects non-JSON and (when strict) replies with
 * more than one top-level object — a model that emits two tool calls
 * did not follow the single-call instruction.
 */
export function extractToolCallJSON(
  text: string,
  opts: { strictSingle?: boolean } = {},
): { ok: boolean; value: unknown } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, value: null };
  const tryParse = (s: string): { ok: boolean; value: unknown } => {
    try {
      return { ok: true, value: JSON.parse(s) };
    } catch {
      return { ok: false, value: null };
    }
  };
  // Whole reply first.
  const whole = tryParse(trimmed);
  if (whole.ok) return whole;
  // First balanced {...} block, string-aware.
  const first = extractFirstBalancedObject(trimmed);
  if (!first) return { ok: false, value: null };
  if (opts.strictSingle) {
    // A second top-level object after the first one fails strict mode.
    const rest = trimmed.slice(first.end).trim();
    if (rest.length > 0 && extractFirstBalancedObject(rest)) {
      return { ok: false, value: null };
    }
  }
  return tryParse(first.text);
}

function extractFirstBalancedObject(
  text: string,
): { text: string; end: number } | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return { text: text.slice(start, i + 1), end: i + 1 };
      }
    }
  }
  return null;
}

/**
 * Parse a tool-call reply: one JSON object, tool in the allowed set,
 * args a plain object. Anything else is not a usable tool call.
 */
export function parseToolCall(
  text: string,
  allowedTools: readonly string[] = PILOT_ALLOWED_TOOLS,
): ToolCallParse {
  const cleaned = stripThinkBlocks(text);
  const parsed = extractToolCallJSON(cleaned, { strictSingle: true });
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
    return { ok: false, tool: null, args: null };
  }
  const value = parsed.value as Record<string, unknown>;
  const tool = typeof value.tool === 'string' ? value.tool : null;
  const args = value.args;
  if (
    !tool ||
    !allowedTools.includes(tool) ||
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args)
  ) {
    return { ok: false, tool, args: null };
  }
  return { ok: true, tool, args: args as Record<string, unknown> };
}

/** Minimal MLCEngine surface this engine uses (real engine satisfies it). */
export interface MLCEngineLike {
  chat: {
    completions: {
      create(req: {
        messages: { role: string; content: string }[];
        temperature: number;
        max_tokens: number;
        stream?: false;
        extra_body?: { enable_thinking?: boolean };
      }): Promise<{
        choices: { message: { content: string | null } }[];
        usage?: { completion_tokens: number; prompt_tokens: number };
      }>;
    };
  };
  resetChat(): Promise<void>;
  unload(): Promise<void>;
}

export type CreateEngineFn = (
  modelId: string,
  config: MLCEngineConfig,
) => Promise<MLCEngineLike>;

/** Default factory: dynamic import so the WebLLM bundle is a lazy chunk. */
export const defaultCreateEngine: CreateEngineFn = async (modelId, config) => {
  const { CreateMLCEngine } = await import('@mlc-ai/web-llm');
  const engine = await CreateMLCEngine(modelId, config);
  return engine as unknown as MLCEngineLike;
};

type ProgressCallback = (p: {
  progress: number;
  status: string;
  file?: string;
}) => void;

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
 * WebLLM 4B engine. Same load/generate/isReady surface as
 * LocalInferenceEngine so the dispatcher in inference.ts can route to
 * it without the call sites (router, pipeline, diagnostics) changing.
 * The system prompt is injected (never imported from inference.ts —
 * that would be a runtime import cycle).
 */
export class WebLLMInferenceEngine {
  private engine: MLCEngineLike | null = null;
  private activeModelId: string | null = null;
  private state: EngineState = idleState();
  private listeners = new Set<() => void>();
  private loading: Promise<boolean> | null = null;

  constructor(
    private systemPrompt: string,
    private createEngine: CreateEngineFn = defaultCreateEngine,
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
    return this.state.status === 'ready' && this.engine !== null;
  }

  async load(
    modelId: string = WEBLLM_MODEL_ID,
    onProgress?: ProgressCallback,
  ): Promise<boolean> {
    if (this.engine && this.activeModelId === modelId) {
      this.state = {
        ...this.state,
        status: 'ready',
        statusMessage: `${WEBLLM_MODEL_NAME} ready (WEBGPU).`,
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
    onProgress?: ProgressCallback,
  ): Promise<boolean> {
    this.activeModelId = modelId;
    this.state = {
      ...this.state,
      status: 'downloading',
      activeModelId: modelId,
      progress: 0,
      // WebLLM manages its own cache; no hub-measured byte size is
      // claimed here — progress is percent-only, never invented bytes.
      cachedBeforeLoad: null,
      downloadedThisLoad: null,
      expectedDownloadBytes: null,
      downloadedBytesEstimate: null,
      lastIntegrity: null,
      statusMessage: `Downloading ${WEBLLM_MODEL_NAME} weights (~${WEBLLM_WEIGHTS_MB} MB)…`,
    };
    this.notify();
    try {
      this.engine = await this.createEngine(modelId, {
        initProgressCallback: (report: {
          progress: number;
          text: string;
        }) => {
          const pct = Math.round((report.progress ?? 0) * 100);
          this.state = {
            ...this.state,
            status: pct >= 100 ? 'loading' : 'downloading',
            progress: pct,
            statusMessage: report.text
              ? `Loading weights: ${pct}% (${report.text})`
              : `Loading weights: ${pct}%`,
          };
          onProgress?.({
            progress: pct,
            status: this.state.statusMessage,
          });
          this.notify();
        },
      });
      this.state = {
        ...this.state,
        status: 'ready',
        progress: 100,
        statusMessage: `${WEBLLM_MODEL_NAME} ready (WEBGPU).`,
        lastAdapter: 'webgpu',
      };
      this.notify();
      return true;
    } catch (err) {
      this.engine = null;
      this.state = {
        ...this.state,
        status: 'failed',
        progress: 0,
        statusMessage: `Model failed to load: ${err instanceof Error ? err.message : String(err)}`,
      };
      this.notify();
      return false;
    }
  }

  /**
   * Generate with the loaded model. Thinking is disabled at request
   * time AND stripped defensively — a tool-call reply must be JSON.
   * tok/s is measured from usage.completion_tokens + wall time; the
   * word estimate is used only when usage is missing.
   */
  async generate(
    prompt: string,
    options: GenerateOptions = {},
  ): Promise<GenerateResult> {
    if (!this.engine || this.state.status !== 'ready') {
      throw new Error(
        'WebLLM engine is not ready — load the Qwen3 4B model first.',
      );
    }
    const maxNewTokens = options.maxNewTokens ?? 256;
    this.state = {
      ...this.state,
      status: 'generating',
      statusMessage: 'Generating…',
    };
    this.notify();
    const started = performance.now();
    try {
      await this.engine.resetChat();
      const response = await this.engine.chat.completions.create({
        messages: [
          { role: 'system', content: this.systemPrompt },
          { role: 'user', content: prompt },
        ],
        temperature: options.temperature ?? 0,
        max_tokens: maxNewTokens,
        stream: false,
        extra_body: { enable_thinking: false },
      });
      const elapsedMs = performance.now() - started;
      let text = response.choices?.[0]?.message?.content ?? '';
      text = stripThinkBlocks(text).trim();
      const completionTokens = response.usage?.completion_tokens;
      const tokenCount =
        typeof completionTokens === 'number' && completionTokens > 0
          ? completionTokens
          : Math.max(1, text.split(/\s+/).filter(Boolean).length);
      const tokensPerSecond =
        Math.round((tokenCount / (elapsedMs / 1000)) * 10) / 10;
      const elapsedMsRounded = Math.round(elapsedMs);
      this.state = {
        ...this.state,
        status: 'ready',
        statusMessage: `${WEBLLM_MODEL_NAME} ready (WEBGPU).`,
        lastTokensPerSecond: tokensPerSecond,
        lastGenerationMs: elapsedMsRounded,
      };
      this.notify();
      options.onToken?.(text);
      return {
        text,
        tokensPerSecond,
        elapsedMs: elapsedMsRounded,
        modelId: this.activeModelId ?? WEBLLM_MODEL_ID,
      };
    } catch (err) {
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
    void this.engine?.unload().catch(() => {
      /* unload is best-effort */
    });
    this.engine = null;
    this.activeModelId = null;
    this.state = idleState();
    this.notify();
  }
}
