/**
 * NVK Agent — diagnostics.
 *
 * CODEXA fix-list item 4: the diagnostic must test real things and report
 * real results. A diagnostic that cannot say FAIL is decoration. Every check
 * here measures something; every result is pass / fail / not-wired with the
 * measured detail attached.
 */
import { localInferenceEngine } from './inference';
import { isWebLLMModelId } from './webllm-engine';
import { modelRegistry } from './model-registry';
import { registrySelfCheck } from './capability-registry';
import { outboundCounter } from './outbound';
import { settingsStore } from './settings';
import { getGenerationEvents, type GenerationEvent } from './pipeline';
import { describeRoute } from './router';
import { listServerMemories } from './sharedMemory';
import type { WeightsIntegrityReport } from './model-integrity';

export type CheckResult = 'pass' | 'fail' | 'not-wired';

export interface DiagnosticCheck {
  name: string;
  result: CheckResult;
  detail: string;
}

export interface DiagnosticsReport {
  at: number;
  checks: DiagnosticCheck[];
  overall: CheckResult;
}

/**
 * Storage estimate, or null when it cannot be measured. The old code
 * caught the failure and returned the string 'storage estimate
 * unavailable' — which the check then reported as PASS. An unmeasured
 * quota is not a passing check: null means the check FAILS (see
 * runDiagnostics below). In Node navigator.storage does not exist, so
 * this returns null there — the storage check fails honestly outside a
 * browser instead of claiming a quota it never measured.
 */
async function storageEstimate(): Promise<string | null> {
  try {
    const est = await navigator.storage.estimate();
    const usedMb = Math.round(((est.usage ?? 0) / 1024 / 1024) * 10) / 10;
    const quotaMb = Math.round(((est.quota ?? 0) / 1024 / 1024) * 10) / 10;
    return `${usedMb} MB used of ${quotaMb} MB quota`;
  } catch {
    return null;
  }
}

/**
 * Detail line for the "Local model loaded" check. The old text always said
 * "Chat is in demo mode" whenever no local model was loaded — wrong since
 * the free cloud gateway (2026-11-23): with the gateway on, the chat
 * answers through Kilo and is NOT in demo mode. demoMode uses the same
 * definition as Chat.tsx (no local model, no provider cloud, gateway off).
 * The check result stays FAIL — no local model IS loaded — only the
 * "demo mode" claim is corrected. Pure function, tested.
 */
export function localModelDetail(engineStatus: string, demoMode: boolean): string {
  return demoMode
    ? `No model loaded (state: ${engineStatus}). Chat is in demo mode.`
    : `No model loaded (state: ${engineStatus}). Chat is answering through the free cloud gateway (Kilo) — not demo mode.`;
}

/**
 * Detail line for the "Outbound network requests" check. The old text at
 * zero said "Nothing has left this device" — false whenever the count was
 * merely unrecorded (the pre-fix tally was in-memory only, so a page
 * reload zeroed it after the gateway had already answered). Zero now
 * means only "none counted this session", never a claim about the device.
 * Pure function, tested.
 */
export function outboundDetail(tally: { total: number; byHost: Record<string, number> }): string {
  if (tally.total === 0) return '0 requests counted this session.';
  return `${tally.total} requests: ${Object.entries(tally.byHost)
    .map(([h, n]) => `${h} (${n})`)
    .join(', ')}.`;
}

/**
 * Detail + result for the "Local model integrity" check. The check
 * FAILS when no model is loaded (integrity unmeasured — the same
 * honesty as the "Local model loaded" check), reports not-wired while
 * the post-load hash is still running or the hub metadata was
 * unreachable, PASSES only on a SHA-256 match against hub metadata,
 * and FAILS on a size/SHA mismatch. Pure function, tested.
 */
export function integrityCheck(
  engineStatus: string,
  report: WeightsIntegrityReport | null,
  modelId?: string | null,
): { result: CheckResult; detail: string } {
  if (engineStatus !== 'ready') {
    return {
      result: 'fail',
      detail: `No model loaded (state: ${engineStatus}) — weights integrity unmeasured.`,
    };
  }
  if (report === null) {
    // WebLLM manages its own model cache — no SHA-256 check runs for
    // it, so "still running" would be a lie that never resolves.
    if (modelId && isWebLLMModelId(modelId)) {
      return {
        result: 'not-wired',
        detail: 'WebLLM manages its own model cache; no independent SHA-256 check runs for this engine — integrity unverified, never claimed.',
      };
    }
    return {
      result: 'not-wired',
      detail: 'Model loaded; the weights integrity check is still running — see this check again in a few seconds.',
    };
  }
  if (report.overall === 'verified') {
    return { result: 'pass', detail: report.detail };
  }
  if (report.overall === 'mismatch') {
    return { result: 'fail', detail: report.detail };
  }
  return { result: 'not-wired', detail: report.detail };
}

/**
 * Detail + result for the "Last answer: inference path" check. The
 * check states plainly which path answered the most recent run —
 * local model, free cloud gateway, owner cloud key, or demo mode —
 * with the evidence id that proves it. No run yet this session is
 * not-wired, never a claim about a run that never happened. A demo-mode
 * run still PASSES this check (the check measures the path, it does
 * not grade it — the "Local model loaded" check already fails for
 * demo mode). Pure function, tested.
 */
export function lastAnswerCheck(
  gen: GenerationEvent | null,
): { result: CheckResult; detail: string } {
  if (!gen) {
    return {
      result: 'not-wired',
      detail: 'No run yet this session — send a message and this check names the path that answered it.',
    };
  }
  const path = describeRoute(gen.route, gen.modelId, gen.demoMode);
  const rate = gen.gatewayCharsPerSecond !== null
    ? ` · gateway answered ${gen.gatewayCharsPerSecond} chars/s`
    : gen.tokensPerSecond !== null
      ? ` · local generation ${gen.tokensPerSecond} tok/s`
      : '';
  return {
    result: 'pass',
    detail: `Last answer via ${path}${rate}${gen.evidenceId ? ` — evidence ${gen.evidenceId}` : ' — no evidence stored (blocked run)'}.`,
  };
}

export async function runDiagnostics(): Promise<DiagnosticsReport> {
  const checks: DiagnosticCheck[] = [];
  const engine = localInferenceEngine.getState();

  // 1. Model loaded?
  if (engine.status === 'ready' && engine.activeModelId) {
    checks.push({
      name: 'Local model loaded',
      result: 'pass',
      detail: `${engine.activeModelId} — adapter ${engine.lastAdapter ?? 'unknown'}, last generation ${engine.lastTokensPerSecond ?? '—'} tok/s.`,
    });
  } else if (engine.status === 'failed') {
    checks.push({
      name: 'Local model loaded',
      result: 'fail',
      detail: engine.statusMessage,
    });
  } else {
    const settings = settingsStore.get();
    const demoMode =
      engine.status !== 'ready' && !settings.cloudEnabled && !settings.freeCloudEnabled;
    checks.push({
      name: 'Local model loaded',
      result: 'fail',
      detail: localModelDetail(engine.status, demoMode),
    });
  }

  // 2. Hardware adapter — measured, not asserted. transformers.js 2.17.2
  // runs WASM only in the browser (its executionProviders are ['wasm'];
  // 'webgpu' is commented out), so navigator.gpu presence is NOT the
  // adapter — v0.1.0 reported "WebGPU present" as if it were in use.
  // 2026-11-27: this check used to return pass unconditionally. It now
  // FAILS when the hardware cannot be measured at all (no navigator, or
  // hardwareConcurrency unknown/zero) — a check that cannot measure is
  // not a passing check.
  const webgpu =
    typeof navigator !== 'undefined' && Boolean((navigator as any).gpu);
  const cores =
    typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency ?? 0) : 0;
  // The adapter is the one actually in use: 'webgpu' is real only when
  // the WebLLM backend loaded the 4B model. Otherwise the old wording
  // stands (transformers.js is WASM-only in the browser).
  const adapterDetail =
    engine.lastAdapter === 'webgpu'
      ? `WebGPU in use (WebLLM engine, ${engine.activeModelId ?? 'Qwen3 4B'}) · ${cores} cores.`
      : `ONNX runtime: WASM (this transformers.js version uses WASM only in the browser). WebGPU ${webgpu ? 'present in this browser, not used' : 'not present'} · ${cores} cores.`;
  checks.push(
    cores > 0
      ? {
          name: 'Hardware adapter',
          result: 'pass',
          detail: adapterDetail,
        }
      : {
          name: 'Hardware adapter',
          result: 'fail',
          detail:
            'Cannot measure hardware: no navigator or hardwareConcurrency unknown, so cores and adapter are unmeasured.',
        },
  );

  // 3. Outbound requests this session — counted, not asserted.
  // 2026-11-27: this check used to return pass unconditionally. The
  // counter can throw (a broken tally read); a throw is now a FAIL,
  // not a silent pass.
  try {
    const outbound = outboundCounter.get();
    checks.push({
      name: 'Outbound network requests (this session)',
      result: 'pass',
      detail: outboundDetail(outbound),
    });
  } catch (err) {
    checks.push({
      name: 'Outbound network requests (this session)',
      result: 'fail',
      detail: `Outbound counter unreadable: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  // 4. Storage. 2026-11-27: this check used to return pass
  // unconditionally — even when the estimate threw and nothing was
  // measured. An unavailable estimate is now a FAIL.
  const storage = await storageEstimate();
  checks.push({
    name: 'Local storage',
    result: storage === null ? 'fail' : 'pass',
    detail:
      storage ??
      'Storage estimate unavailable — navigator.storage.estimate() threw or is missing, so usage/quota cannot be measured.',
  });

  // 5. Registry self-check.
  const self = registrySelfCheck();
  checks.push({
    name: 'Capability registry self-check',
    result: self.ok ? 'pass' : 'fail',
    detail: self.ok
      ? 'No OPERATIONAL capability lacks evidence.'
      : self.violations.join('; '),
  });

  // 6. Registry state — the result follows the status. A FAILED registry
  // reported as 'pass' would hide a broken model behind a green overall.
  const regStatus = modelRegistry.getStatus();
  checks.push({
    name: 'Model registry state',
    result: regStatus === 'READY' ? 'pass' : regStatus === 'FAILED' ? 'fail' : 'not-wired',
    detail: `${regStatus}: ${modelRegistry.getStatusMessage()}`,
  });

  // 7. Local model integrity — cached weights size + SHA-256 against
  // the Hugging Face hub metadata (v0.1.10). A hash match is the only
  // PASS; an unmeasured, still-running or unverified check never
  // passes. See integrityCheck above.
  const integrity = integrityCheck(engine.status, engine.lastIntegrity, engine.activeModelId);
  checks.push({ name: 'Local model integrity', result: integrity.result, detail: integrity.detail });

  // 8. Last answer: inference path — which path answered the most
  // recent run, with its evidence id. The path is read from the
  // recorded generation event, never inferred from settings (a
  // setting says what COULD answer; the event says what DID).
  const gens = getGenerationEvents();
  const lastAnswer = lastAnswerCheck(gens.length > 0 ? gens[gens.length - 1] : null);
  checks.push({ name: 'Last answer: inference path', result: lastAnswer.result, detail: lastAnswer.detail });

  // 9. Shared memory (CODEXA /memory) — a live list call against the
  // Worker's memory endpoint. Pass carries the stored item count under
  // this device's memory key; not-configured (no KV binding) is
  // not-wired, never a pass; unreachable is a fail. The check never
  // writes — it only lists.
  try {
    const mem = await listServerMemories();
    if (!mem.configured) {
      checks.push({
        name: 'Shared memory (CODEXA /memory)',
        result: 'not-wired',
        detail: 'Server memory is not configured on the Worker (no KV binding) — memories stay on this device.',
      });
    } else if (mem.ok) {
      checks.push({
        name: 'Shared memory (CODEXA /memory)',
        result: 'pass',
        detail: `Worker memory endpoint live; ${mem.count ?? 0} item(s) stored under this device's memory key.`,
      });
    } else {
      checks.push({
        name: 'Shared memory (CODEXA /memory)',
        result: 'fail',
        detail: `Worker memory endpoint answered with an error: ${mem.error ?? 'request_failed'}.`,
      });
    }
  } catch (err) {
    checks.push({
      name: 'Shared memory (CODEXA /memory)',
      result: 'fail',
      detail: `Worker memory endpoint unreachable: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  const overall: CheckResult = checks.some((c) => c.result === 'fail')
    ? 'fail'
    : checks.some((c) => c.result === 'not-wired')
      ? 'not-wired'
      : 'pass';

  return { at: Date.now(), checks, overall };
}
