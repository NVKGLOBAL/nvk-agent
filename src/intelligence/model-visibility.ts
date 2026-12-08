/**
 * NVK Agent — which models may be offered on this device.
 *
 * Two rules, both pure functions so they are testable without a browser:
 * 1. The 4B WebLLM model is desktop-WebGPU only (existing rule, moved
 *    here unchanged): hidden on phones and on browsers without WebGPU.
 * 2. Sidecar models (Ollama on a Mac at 127.0.0.1:11434) only run where
 *    Ollama can exist: a local dev server. On the hosted site they are a
 *    dead option — a phone user could pick one and it could never run —
 *    so they are hidden there. The 0.5B model stays the default and the
 *    phone path in every case.
 */
import type { ModelDescriptor } from './model-registry';
import { WEBLLM_MODEL_ID, isWebLLMEligible } from './webllm-engine';

export interface ModelVisibilityOpts {
  webgpuAvailable: boolean;
  lowMemoryDevice: boolean;
  /** window.location.hostname, or '' when there is no window (tests). */
  hostname: string;
}

export function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '';
}

export function visibleModels(
  catalog: ModelDescriptor[],
  opts: ModelVisibilityOpts,
): ModelDescriptor[] {
  return catalog.filter((m) => {
    if (
      m.id === WEBLLM_MODEL_ID &&
      !isWebLLMEligible(opts.webgpuAvailable, opts.lowMemoryDevice)
    ) {
      return false;
    }
    if (m.runtime === 'sidecar' && !isLocalHost(opts.hostname)) {
      return false;
    }
    return true;
  });
}

/** True when at least one sidecar model in the catalog is hidden here. */
export function sidecarHidden(
  catalog: ModelDescriptor[],
  opts: ModelVisibilityOpts,
): boolean {
  return catalog.some(
    (m) => m.runtime === 'sidecar' && !isLocalHost(opts.hostname),
  );
}
