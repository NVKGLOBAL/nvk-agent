/**
 * NVK Agent — local model registry.
 *
 * Adapted from CODEXA's LocalModelRegistryService, with the theater removed:
 *   - No placeholder SHA-256 hashes. `expectedSha256` is null until it is
 *     fetched from the model's real hub metadata; a model whose hash is
 *     unknown is labelled "integrity unverified", never "verified".
 *   - No fake progress loop. Download progress comes from the real engine.
 *   - The readiness gate is the real milestone-10 test: load the model and
 *     ask "2+2? Answer in one word." A model that cannot answer "4" is not
 *     marked READY.
 */
import {
  INFERENCE_MODELS,
  LocalInferenceEngine,
  checkMilestone10Answer,
  localInferenceEngine,
} from './inference';
import { fetchHubWeightsMeta, formatBytes, type HubWeightsFile } from './model-integrity';

export type RegistryStatus =
  | 'DETECTING_HARDWARE'
  | 'MODEL_NOT_INSTALLED'
  | 'AWAITING_CONSENT'
  | 'DOWNLOADING'
  | 'LOADING_MODEL'
  | 'VALIDATING'
  | 'READY'
  | 'FAILED'
  | 'OFFLINE';

export interface ModelDescriptor {
  id: string;
  name: string;
  family: 'SmolLM' | 'Qwen' | 'Flan-T5' | 'GPT-2';
  parameters: string;
  downloadSizeMb: number;
  requiredRamGb: number;
  runtime: 'wasm_cpu' | 'webgpu' | 'sidecar';
  quantization: string;
  description: string;
  /** Real SHA-256 of the weights, fetched from hub metadata when available. Null = unverified. */
  expectedSha256: string | null;
  isInstalled: boolean;
  isLoaded: boolean;
  isRecommended: boolean;
}

export const MODEL_CATALOG: ModelDescriptor[] = [
  // Small-model probe, 2026-11-21 (mobile default search): NO smaller model
  // that actually answers 2+2 was found, so Qwen1.5-0.5B-Chat stays the
  // default on every device. Probed in Node: Xenova/SmolLM-135M[-Instruct]
  // and SmolLM2/Qwen2-0.5B-Instruct all return HTTP 401 from the Hugging
  // Face hub (unverifiable here); LaMini-Flan-T5-77M (94 MB) answered
  // "2+2 is a word that has two equal sides." (FAIL); distilgpt2 (82 MB)
  // "answered" by counting "1.2.1.2.3.4.5.6" — a false pass under the old
  // word-boundary check, correctly FAILED by the tightened token check.
  // The iPhone crash path is therefore mitigated, not model-swapped: browser
  // cache ON (a crash no longer forces a full re-download), WASM threads
  // capped to 2 on low-memory devices, and an honest low-memory warning
  // before download. See docs/MILESTONE-10.md.
  {
    id: 'Xenova/Qwen1.5-0.5B-Chat',
    name: 'Qwen 1.5 0.5B Chat',
    family: 'Qwen',
    parameters: '0.5B',
    downloadSizeMb: 460,
    requiredRamGb: 1.0,
    runtime: 'wasm_cpu',
    quantization: 'onnx',
    description:
      'Default. Compact chat model; answers 2+2 correctly with its chat template. Validated by milestone-10 (2026-11-21).',
    expectedSha256: null,
    isInstalled: false,
    isLoaded: false,
    isRecommended: true,
  },
  {
    id: 'Xenova/LaMini-Flan-T5-248M',
    name: 'LaMini Flan-T5 248M',
    family: 'Flan-T5',
    parameters: '248M',
    downloadSizeMb: 248,
    requiredRamGb: 0.5,
    runtime: 'wasm_cpu',
    quantization: 'onnx',
    description:
      'Fast instruction model, CPU/WASM, no GPU. Weak at arithmetic — probed 2026-11-21: five prompt shapes all failed 2+2. Kept for instruction tasks, not the default.',
    expectedSha256: null,
    isInstalled: false,
    isLoaded: false,
    isRecommended: false,
  },
  {
    id: 'Xenova/LaMini-Flan-T5-783M',
    name: 'LaMini Flan-T5 783M',
    family: 'Flan-T5',
    parameters: '783M',
    downloadSizeMb: 783,
    requiredRamGb: 1.5,
    runtime: 'wasm_cpu',
    quantization: 'onnx',
    description: 'Larger instruction model with stronger prompt understanding on CPU.',
    expectedSha256: null,
    isInstalled: false,
    isLoaded: false,
    isRecommended: false,
  },
  {
    id: 'Xenova/distilgpt2',
    name: 'DistilGPT-2',
    family: 'GPT-2',
    parameters: '82M',
    downloadSizeMb: 82,
    requiredRamGb: 0.3,
    runtime: 'wasm_cpu',
    quantization: 'onnx',
    description:
      'Instant-loading micro engine. Smallest model in the catalog — but it does NOT answer questions: probed 2026-11-21 it "answered" 2+2 by counting "1.2.1.2.3.4.5.6" (fails the tightened milestone check). Load-anywhere fallback only, never the default, never READY.',
    expectedSha256: null,
    isInstalled: false,
    isLoaded: false,
    isRecommended: false,
  },
  // AETHER Phase 1 Step 2 (2026-12-02): the WebLLM 4B model. NOT a
  // Transformers.js model — the engine dispatcher in inference.ts
  // routes this id to the WebLLM backend; doLoad never sees it.
  // Opt-in only, desktop WebGPU only, and UNMEASURED until the pilot
  // (?pilot=webllm-4b) runs on a real desktop: decode tok/s and
  // tool-call JSON parse rate are unknown, and the entry says so.
  // The 0.5B model stays the default and the phone path.
  {
    id: 'Qwen3-4B-q4f16_1-MLC',
    name: 'Qwen3 4B Instruct (WebLLM)',
    family: 'Qwen',
    parameters: '4B',
    downloadSizeMb: 2500,
    requiredRamGb: 4.0,
    runtime: 'webgpu',
    quantization: 'q4f16',
    description:
      'Experimental WebLLM pilot (AETHER Phase 1 Step 2). Desktop Chrome/Edge with WebGPU only — ~2.5 GB download, 3.4 GB VRAM. Decode speed and tool-call parse rate are UNMEASURED on this device until the pilot runs (see aether-webllm-4b-pilot-2026-12-02.md). Phone stays on the 0.5B model.',
    expectedSha256: null,
    isInstalled: false,
    isLoaded: false,
    isRecommended: false,
  },
  // AETHER Phase 1 Step 3 (2026-12-02): the native sidecar models
  // (Ollama on this machine, 127.0.0.1:11434). NOT Transformers.js
  // models and NOT downloads — the engine dispatcher in inference.ts
  // routes these ids to the sidecar backend; doLoad never sees them.
  // The sidecar is opt-in only, desktop only, and UNPROVEN live: no
  // Ollama server exists in this environment and no Mac has run the
  // handshake (see the sidecar contract §7 for the procedure). The
  // 0.5B model stays the default and the phone path. A missing sidecar
  // or a missing model fails with a plain message — never auto-pull,
  // never a silent swap to another model.
  {
    id: 'qwen3:8b',
    name: 'Qwen3 8B Instruct (Sidecar)',
    family: 'Qwen',
    parameters: '8B',
    downloadSizeMb: 5000,
    requiredRamGb: 16.0,
    runtime: 'sidecar',
    quantization: 'Q4_K_M',
    description:
      'Reference Tier 1 model for the native sidecar (AETHER Phase 1 Step 3). Ollama on this machine (ollama serve + ollama pull qwen3:8b, ~5 GB, explicit user action). 16 GB Mac. Logprob capture on every call. UNPROVEN live until the Mac handshake runs.',
    expectedSha256: null,
    isInstalled: false,
    isLoaded: false,
    isRecommended: false,
  },
  {
    id: 'qwen3:4b',
    name: 'Qwen3 4B Instruct (Sidecar)',
    family: 'Qwen',
    parameters: '4B',
    downloadSizeMb: 2500,
    requiredRamGb: 8.0,
    runtime: 'sidecar',
    quantization: 'Q4_K_M',
    description:
      'Fallback Tier 1 model for the native sidecar (AETHER Phase 1 Step 3). Ollama on this machine (ollama pull qwen3:4b, ~2.5 GB, explicit user action). 8 GB Mac. Same contract as qwen3:8b. UNPROVEN live until the Mac handshake runs.',
    expectedSha256: null,
    isInstalled: false,
    isLoaded: false,
    isRecommended: false,
  },
];

export const MILESTONE_10_PROMPT = 'What is 2+2? Answer in one word.';
export const MILESTONE_10_EXPECTED = '4';

export class ModelRegistry {
  private status: RegistryStatus = 'OFFLINE';
  private statusMessage = 'Local inference offline.';
  private activeModelId: string = MODEL_CATALOG[0].id;
  private models = new Map<string, ModelDescriptor>(
    MODEL_CATALOG.map((m) => [m.id, { ...m }]),
  );
  private listeners = new Set<() => void>();
  private engine: LocalInferenceEngine;

  constructor(engine: LocalInferenceEngine = localInferenceEngine) {
    this.engine = engine;
  }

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
        /* never break the registry */
      }
    });
  }

  getStatus(): RegistryStatus {
    return this.status;
  }

  getStatusMessage(): string {
    return this.statusMessage;
  }

  getModels(): ModelDescriptor[] {
    return Array.from(this.models.values());
  }

  getActiveModel(): ModelDescriptor | null {
    return this.models.get(this.activeModelId) ?? null;
  }

  private setStatus(status: RegistryStatus, message: string) {
    this.status = status;
    this.statusMessage = message;
    this.notify();
  }

  /** Hardware tier, measured from the real device — never asserted. */
  detectHardware(): { cores: number; memoryGb: number; webgpu: boolean; tier: string } {
    const cores =
      typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 0 : 0;
    const memoryGb =
      typeof navigator !== 'undefined'
        ? Math.round(((navigator as any).deviceMemory ?? 0) * 10) / 10
        : 0;
    const webgpu =
      typeof navigator !== 'undefined' && Boolean((navigator as any).gpu);
    const tier = webgpu
      ? 'BALANCED_WEBGPU'
      : cores >= 4
        ? 'BALANCED_WASM'
        : 'LOW_END_WASM';
    return { cores, memoryGb, webgpu, tier };
  }

  /**
   * Install with explicit user consent. The download itself is the engine's
   * real load; this method only gates it on consent and runs the real
   * milestone-10 validation before declaring READY. Before the load it
   * fetches the hub metadata (byte size + LFS SHA-256) for the weights
   * file, so progress is reported in real bytes and the cached weights
   * are verified against the hub afterwards. A hub fetch failure does
   * not block the install — progress is then percent-only and the
   * integrity verdict is "unverified", never a fabricated size.
   */
  async installWithConsent(modelId: string, consent: boolean): Promise<boolean> {
    const model = this.models.get(modelId);
    if (!model) throw new Error(`Model '${modelId}' is not in the registry.`);
    if (!consent) {
      this.setStatus(
        'AWAITING_CONSENT',
        `Download of ${model.name} (${model.downloadSizeMb} MB) requires your approval.`,
      );
      return false;
    }

    this.activeModelId = modelId;
    let hubMeta: HubWeightsFile[] | null = null;
    try {
      hubMeta = await fetchHubWeightsMeta(modelId);
    } catch {
      hubMeta = null;
    }
    const expectedBytes =
      hubMeta && hubMeta.length > 0
        ? hubMeta.reduce((sum, f) => sum + f.sizeBytes, 0)
        : null;
    this.setStatus(
      'DOWNLOADING',
      expectedBytes !== null
        ? `Downloading ${model.name} weights (${formatBytes(expectedBytes)} expected, hub-measured${hubMeta?.[0]?.sha256 ? `, SHA-256 ${hubMeta[0].sha256.slice(0, 12)}…` : ''})…`
        : `Downloading ${model.name} weights (hub size unknown — progress will be percent-only)…`,
    );
    const loaded = await this.engine.load(modelId, (p) => {
      this.setStatus('DOWNLOADING', `Downloading ${model.name} weights: ${p.progress}%`);
    }, { hubMeta });
    if (!loaded) {
      this.setStatus('FAILED', `Download failed: ${this.engine.getState().statusMessage}`);
      return false;
    }

    model.isInstalled = true;
    return this.validateActiveModel();
  }

  /**
   * Milestone-10 validation: the model must answer "2+2" with "4" before it
   * is marked READY. A model that cannot do this is FAILED, not ready.
   */
  async validateActiveModel(): Promise<boolean> {
    const model = this.getActiveModel();
    if (!model) return false;
    this.setStatus('VALIDATING', `Validating ${model.name}: asking "2+2"…`);
    try {
      const result = await this.engine.generate(MILESTONE_10_PROMPT, {
        maxNewTokens: 16,
        temperature: 0,
      });
      const check = checkMilestone10Answer(result.text);
      if (check.pass) {
        model.isLoaded = true;
        // Integrity is computed asynchronously after the load; include
        // it when it has already finished, otherwise say so honestly —
        // Diagnostics carries the verdict once the check lands.
        const integrity = this.engine.getState().lastIntegrity;
        const integrityNote = integrity
          ? ` Weights integrity: ${integrity.detail}`
          : ' Weights integrity check still running — see Diagnostics.';
        this.setStatus(
          'READY',
          `${model.name} operational — answered "2+2" with "${check.matched}" in ${result.elapsedMs} ms (${result.tokensPerSecond} tok/s). Answer: ${result.text.trim().slice(0, 80)}${integrityNote}`,
        );
        return true;
      }
      this.setStatus(
        'FAILED',
        `Validation failed: ${model.name} answered "${result.text.trim()}" to "2+2" (expected "4" or "four").`,
      );
      return false;
    } catch (err) {
      this.setStatus(
        'FAILED',
        `Validation failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}

export const modelRegistry = new ModelRegistry();
